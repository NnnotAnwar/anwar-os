"""Client for the web app's internal Budget API (/api/internal/budget-bot/*).

The bot keeps no expense data of its own: every expense is a Budget transaction
in anwar.os, read and written through these signed HTTP calls. The web app acts
as the site owner with row-level security on.

Expenses (and income entries) come back as plain dicts (what render.py and the
handlers read):

    id           Budget transaction id (uuid string)
    kind         "expense" or "income"
    amount_minor spent (or received), positive minor units
    currency     the account's currency
    original     (amount_minor, currency) as typed in another currency, or None
    category_id  uuid or None (uncategorised)
    category     category name, "Uncategorised" when there is none
    note         None when empty (without the original amount Budget keeps at its end)
    occurred_on  date it counts for
    created_at   aware datetime it was recorded
    timed        True when created_at falls on occurred_on (then its time is shown)
    when         created_at when timed, else midnight of occurred_on (Prague)
    group_id     top-level category id (a subcategory's parent) when the API sends it, else category_id
    group        its name
    base_minor   amount_minor in Budget's base currency (from a range), None when unknown or without a rate
"""

from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any
from urllib.parse import urlencode

import aiohttp
from yarl import URL

from .config import DEFAULT_CURRENCY
from .periods import local_midnight, to_local
from .signing import signed_headers

log = logging.getLogger(__name__)

PREFIX = "/api/internal/budget-bot"
TIMEOUT = aiohttp.ClientTimeout(total=20, connect=5)
UNCATEGORISED = "Uncategorised"
# Categories and accounts change rarely; one setup call per this many seconds.
SETUP_TTL_SECONDS = 30.0

Expense = dict[str, Any]


class ApiError(Exception):
    """A non-2xx answer. `message` is safe to show to the owner when `status` is 4xx."""

    def __init__(self, status: int, code: str, message: str | None = None):
        super().__init__(f"{status} {code}: {message or ''}".strip())
        self.status = status
        self.code = code
        self.message = message

    @property
    def gone(self) -> bool:
        """The expense was deleted (in the app or another chat) or never was one."""
        return self.status == 404 and self.code == "gone"


class ApiUnreachable(Exception):
    """No answer at all: connection refused, DNS, timeout. The app is down or restarting."""


def parse_expense(data: dict[str, Any]) -> Expense:
    occurred_on = date.fromisoformat(data["occurredOn"])
    created_at = datetime.fromisoformat(data["recordedAt"].replace("Z", "+00:00"))
    timed = to_local(created_at).date() == occurred_on
    original = data.get("original")
    return {
        "id": data["id"],
        "kind": data.get("kind") or "expense",
        "amount_minor": int(data["amountMinor"]),
        "currency": data["currency"],
        "original": (int(original["amountMinor"]), original["currency"]) if original else None,
        "category_id": data.get("categoryId"),
        "category": data.get("categoryName") or UNCATEGORISED,
        "note": data.get("note") or None,
        "occurred_on": occurred_on,
        "created_at": created_at,
        "timed": timed,
        "when": created_at if timed else local_midnight(occurred_on),
        "account": data.get("accountName"),
        # From a range: the top-level category, where Budget nets a refund against spending, and the amount in
        # the base currency (None without a ČNB rate). See counting.py.
        "group_id": data.get("groupId", data.get("categoryId")),
        "group": data.get("groupName") or data.get("categoryName") or UNCATEGORISED,
        "base_minor": int(data["baseAmountMinor"]) if data.get("baseAmountMinor") is not None else None,
    }


@dataclass(frozen=True)
class Totals:
    """Spent today and this month, and received this month (per currency), as the web app counted right
    after a change. Other currencies are already counted in the base currency where ČNB has a rate."""

    day: dict[str, int] = field(default_factory=dict)
    month: dict[str, int] = field(default_factory=dict)
    month_income: dict[str, int] = field(default_factory=dict)

    @classmethod
    def parse(cls, data: dict[str, Any] | None) -> Totals:
        data = data or {}
        return cls(
            day={k: int(v) for k, v in (data.get("day") or {}).items()},
            month={k: int(v) for k, v in (data.get("monthTotals") or {}).items()},
            month_income={k: int(v) for k, v in (data.get("monthIncome") or {}).items()},
        )


@dataclass(frozen=True)
class Category:
    id: str
    name: str
    uses: int = 0
    parent: str | None = None


def _categories(items: list[dict[str, Any]] | None) -> list[Category]:
    return [Category(id=c["id"], name=c["name"], uses=int(c.get("uses") or 0), parent=c.get("parentName")) for c in items or []]


@dataclass(frozen=True)
class Setup:
    currency: str
    default_account_id: str | None
    categories: list[Category]
    accounts: list[dict[str, Any]]
    timezone: str = "Europe/Prague"
    income_categories: list[Category] = field(default_factory=list)

    @classmethod
    def parse(cls, data: dict[str, Any]) -> Setup:
        return cls(
            currency=data.get("currency") or DEFAULT_CURRENCY,
            default_account_id=data.get("defaultAccountId"),
            categories=_categories(data.get("categories")),
            accounts=list(data.get("accounts", [])),
            timezone=data.get("timezone") or "Europe/Prague",
            income_categories=_categories(data.get("incomeCategories")),
        )

    def categories_for(self, kind: str) -> list[Category]:
        """Expense or income categories, most used first."""
        return self.income_categories if kind == "income" else self.categories


@dataclass(frozen=True)
class Limit:
    """The monthly limit an expense counts against (its category's, or the parent's), right after a change.

    Minor units in Budget's base currency; left_minor goes negative once over.
    status: "ok" under 90 %, "near" from 90 %, "over" at 100 %.
    """

    name: str
    limit_minor: int
    spent_minor: int
    left_minor: int
    percent: int
    status: str
    currency: str

    @classmethod
    def parse(cls, data: dict[str, Any] | None) -> Limit | None:
        if not data:
            return None
        return cls(
            name=data["name"],
            limit_minor=int(data["limitMinor"]),
            spent_minor=int(data["spentMinor"]),
            left_minor=int(data["leftMinor"]),
            percent=int(data.get("percent") or 0),
            status=data.get("status") or "ok",
            currency=data.get("currency") or DEFAULT_CURRENCY,
        )


@dataclass(frozen=True)
class Saved:
    """Result of a write: the expense as stored, the running totals and, when its category has one, the limit."""

    expense: Expense
    totals: Totals
    limit: Limit | None = None

    @classmethod
    def parse(cls, data: dict[str, Any]) -> Saved:
        return cls(parse_expense(data["expense"]), Totals.parse(data.get("totals")), Limit.parse(data.get("limit")))


@dataclass(frozen=True)
class Draft:
    """A parsed entry without a clear category: the bot asks for one. The amount is in `currency`, as typed."""

    amount_minor: int
    note: str | None
    occurred_on: date
    currency: str
    kind: str = "expense"


@dataclass(frozen=True)
class TransferAccount:
    id: str
    name: str
    currency: str
    balance_minor: int

    @classmethod
    def parse(cls, data: dict[str, Any]) -> TransferAccount:
        return cls(id=data["id"], name=data["name"], currency=data["currency"], balance_minor=int(data.get("balanceMinor") or 0))


@dataclass(frozen=True)
class Transfer:
    """Money moved between two of the owner's accounts (both legs of one Budget transfer)."""

    id: str  # the transfer id both legs share
    amount_minor: int
    currency: str
    occurred_on: date
    recorded_at: datetime
    source: TransferAccount
    target: TransferAccount

    @classmethod
    def parse(cls, data: dict[str, Any]) -> Transfer:
        return cls(
            id=data["id"],
            amount_minor=int(data["amountMinor"]),
            currency=data["currency"],
            occurred_on=date.fromisoformat(data["occurredOn"]),
            recorded_at=datetime.fromisoformat(data["recordedAt"].replace("Z", "+00:00")),
            source=TransferAccount.parse(data["from"]),
            target=TransferAccount.parse(data["to"]),
        )


@dataclass(frozen=True)
class TransferDraft:
    """A transfer without a target account: the bot shows the accounts it can go to."""

    amount_minor: int
    currency: str
    source: TransferAccount
    accounts: list[TransferAccount]
    unmatched: str | None  # the words that named no account


class BudgetApi:
    def __init__(self, base_url: str, secret: str, session: aiohttp.ClientSession | None = None):
        self.base_url = base_url.rstrip("/")
        self._secret = secret
        self._session = session
        self._owns_session = session is None
        self._setup: Setup | None = None
        self._setup_at = 0.0

    async def __aenter__(self) -> BudgetApi:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    async def close(self) -> None:
        if self._owns_session and self._session is not None:
            await self._session.close()
            self._session = None

    def _client(self) -> aiohttp.ClientSession:
        if self._session is None:
            self._session = aiohttp.ClientSession(timeout=TIMEOUT)
        return self._session

    async def _request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        payload: Any = None,
        timeout: aiohttp.ClientTimeout | None = None,
    ) -> Any:
        path_and_query = PREFIX + path
        if params:
            path_and_query += "?" + urlencode({k: v for k, v in params.items() if v is not None})
        body = "" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        headers = signed_headers(self._secret, method, path_and_query, body)
        if body:
            headers["content-type"] = "application/json"
        # encoded=True: send the path exactly as signed (no re-quoting).
        url = URL(self.base_url + path_and_query, encoded=True)
        try:
            async with self._client().request(
                method, url, data=body.encode("utf-8") if body else None, headers=headers, timeout=timeout or TIMEOUT
            ) as resp:
                status = resp.status
                text = await resp.text()
        except (aiohttp.ClientError, TimeoutError, OSError) as exc:
            raise ApiUnreachable(f"{method} {path}: {type(exc).__name__}: {exc}") from exc
        try:
            data = json.loads(text) if text else None
        except ValueError:
            data = None
        if status >= 400:
            code = data.get("error", "error") if isinstance(data, dict) else "error"
            message = data.get("message") if isinstance(data, dict) else None
            raise ApiError(status, code, message)
        return data

    # --- setup ----------------------------------------------------------------

    async def setup(self, *, fresh: bool = False) -> Setup:
        """Categories (frequent first), accounts and currency; cached for a few seconds."""
        if fresh or self._setup is None or time.monotonic() - self._setup_at > SETUP_TTL_SECONDS:
            self._setup = Setup.parse(await self._request("GET", "/setup"))
            self._setup_at = time.monotonic()
        return self._setup

    def forget_setup(self) -> None:
        """After a write the usage order changes; the next setup() asks again."""
        self._setup = None

    async def currency(self) -> str:
        try:
            return (await self.setup()).currency
        except (ApiError, ApiUnreachable):
            return DEFAULT_CURRENCY

    # --- writes ---------------------------------------------------------------

    async def quick(self, text: str, *, currency: str | None = None, kind: str = "expense") -> Saved | Draft:
        """Parse one line in Budget and save it, or get a draft back when no category is clear.

        currency: what the amount was typed in (None: the default account's); kind "income" for money in.
        """
        payload: dict[str, Any] = {"text": text, "requireCategory": True}
        if currency:
            payload["currency"] = currency
        if kind != "expense":
            payload["kind"] = kind
        data = await self._request("POST", "/expenses/quick", payload=payload)
        if data.get("status") == "created":
            self.forget_setup()
            return Saved.parse(data)
        draft = data["draft"]
        return Draft(
            amount_minor=int(draft["amountMinor"]),
            note=draft.get("note") or None,
            occurred_on=date.fromisoformat(draft["occurredOn"]),
            currency=draft.get("currency") or DEFAULT_CURRENCY,
            kind=draft.get("kind") or kind,
        )

    async def create(
        self,
        amount_minor: int,
        category_id: str | None,
        note: str | None,
        occurred_on: date | None = None,
        *,
        currency: str | None = None,
        kind: str = "expense",
    ) -> Saved:
        payload: dict[str, Any] = {"amountMinor": amount_minor, "categoryId": category_id, "note": note or ""}
        if occurred_on is not None:
            payload["occurredOn"] = occurred_on.isoformat()
        if currency:
            payload["currency"] = currency
        if kind != "expense":
            payload["kind"] = kind
        data = await self._request("POST", "/expenses", payload=payload)
        self.forget_setup()
        return Saved.parse(data)

    async def get(self, expense_id: str) -> Saved:
        data = await self._request("GET", "/expense", params={"id": expense_id})
        return Saved.parse(data)

    async def update(
        self,
        expense_id: str,
        *,
        amount_minor: int | None = None,
        category_id: str | None = None,
        note: str | None = None,
        currency: str | None = None,
    ) -> Saved:
        """Change the given fields; note="" removes the note.

        currency: what amount_minor is in; None keeps the entry's (the one it was typed in, for 12 EUR saved in CZK).
        """
        payload: dict[str, Any] = {"id": expense_id}
        if amount_minor is not None:
            payload["amountMinor"] = amount_minor
            if currency:
                payload["currency"] = currency
        if category_id is not None:
            payload["categoryId"] = category_id
        if note is not None:
            payload["note"] = note
        data = await self._request("POST", "/expense/update", payload=payload)
        if category_id is not None:
            self.forget_setup()
        return Saved.parse(data)

    async def delete(self, expense_id: str) -> Saved:
        """Deletes it; returns it as it was."""
        data = await self._request("POST", "/expense/delete", payload={"id": expense_id})
        self.forget_setup()
        return Saved.parse(data)

    # --- reads ----------------------------------------------------------------

    async def recent(self, limit: int, offset: int = 0) -> tuple[list[Expense], int]:
        """A page of expenses, newest first, and how many there are."""
        data = await self._request("GET", "/expenses/recent", params={"limit": limit, "offset": offset})
        return [parse_expense(x) for x in data["items"]], int(data["total"])

    async def between(self, first: date, last: date) -> list[Expense]:
        """Expenses on the days first..last (inclusive), oldest first."""
        data = await self._request("GET", "/expenses/range", params={"from": first.isoformat(), "to": last.isoformat()})
        if data.get("truncated"):
            log.warning("range truncated by the web app", extra={"from": first.isoformat(), "to": last.isoformat()})
        return [parse_expense(x) for x in data["items"]]

    async def entries_between(self, first: date, last: date) -> tuple[list[Expense], str]:
        """Expenses and income entries on the days first..last (inclusive), oldest first, and Budget's base
        currency: what the overviews count spending from, refunds included (counting.py)."""
        params = {"from": first.isoformat(), "to": last.isoformat(), "entries": "all"}
        data = await self._request("GET", "/expenses/range", params=params)
        if data.get("truncated"):
            log.warning("range truncated by the web app", extra={"from": first.isoformat(), "to": last.isoformat()})
        return [parse_expense(x) for x in data["items"]], data.get("baseCurrency") or DEFAULT_CURRENCY

    async def limits(self) -> dict[str, Any]:
        """This month's category limits for /limits: {"month", "today", "currency", "items", "url"}; each item
        has name, limitMinor, spentMinor, leftMinor, percent, status, paceMinor (limits.py renders it)."""
        return await self._request("GET", "/limits")

    async def subscriptions(self) -> dict[str, Any]:
        """Budget's recurring expenses for /subscriptions: {"today", "currency", "items", "subscriptions",
        "allRecurring", "url"}; amounts are positive minor units (subscriptions.py renders it)."""
        return await self._request("GET", "/subscriptions")

    # --- transfers (handlers/transfer.py) ----------------------------------------------

    async def transfer(
        self,
        amount_minor: int,
        *,
        currency: str | None = None,
        source: str | None = None,
        target: str | None = None,
        source_id: str | None = None,
        target_id: str | None = None,
    ) -> Transfer | TransferDraft:
        """Move money between own accounts. source/target are words naming them ("cash", "savings"), *_id the
        accounts themselves; no source means the default account. Without a (matching) target: a draft."""
        payload: dict[str, Any] = {"amountMinor": amount_minor}
        for key, value in (
            ("currency", currency),
            ("from", source),
            ("to", target),
            ("fromAccountId", source_id),
            ("toAccountId", target_id),
        ):
            if value:
                payload[key] = value
        data = await self._request("POST", "/transfer", payload=payload)
        if data.get("status") == "created":
            self.forget_setup()
            return Transfer.parse(data["transfer"])
        draft = data["draft"]
        return TransferDraft(
            amount_minor=int(draft["amountMinor"]),
            currency=draft["currency"],
            source=TransferAccount.parse(draft["from"]),
            accounts=[TransferAccount.parse(x) for x in draft.get("accounts", [])],
            unmatched=draft.get("unmatched") or None,
        )

    async def undo_transfer(self, transfer_id: str) -> Transfer:
        """Deletes both legs; returns the transfer as it was (balances after the undo)."""
        data = await self._request("POST", "/transfer/undo", payload={"id": transfer_id})
        self.forget_setup()
        return Transfer.parse(data["transfer"])

    # --- tips (tips.py) --------------------------------------------------------------

    async def tips_due(self) -> dict[str, Any]:
        """{"due", "date", "label", "shift": {"title", "location", "from", "to"} | None}."""
        return await self._request("GET", "/tips/due")

    async def tips_ack(self, day: str) -> None:
        await self._request("POST", "/tips/ack", payload={"date": day})

    async def save_tips(self, day: str, amount_minor: int) -> dict[str, Any]:
        """Income in Budget's Tips category: {"id", "date", "label", "amountMinor", "currency", "monthMinor", "month"}."""
        return await self._request("POST", "/tips", payload={"date": day, "amountMinor": amount_minor})

    async def undo_tips(self, tips_id: str) -> None:
        await self._request("POST", "/tips/undo", payload={"id": tips_id})

    # --- heartbeat ----------------------------------------------------------------

    async def heartbeat(self, version: str, started_at: datetime) -> None:
        await self._request("POST", "/heartbeat", payload={"version": version, "startedAt": started_at.isoformat()})
