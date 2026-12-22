"""An in-memory stand-in for the web app's Budget API (/api/internal/budget-bot/*).

A real aiohttp server on localhost, so the bot's BudgetApi client is exercised over
HTTP exactly as in production: signatures are checked like the web app does (wrong
secret -> 401), JSON in and out, the same error shapes ({"error", "message"}).

The Budget logic is a small model of the real thing (src/modules/budget/bot-api):
expense and income categories, a default CZK account (tests can add more), quick add
("250 food lunch", "250 coffee", "90 food yesterday", a note filed before, "+25000
salary"), other currencies (an account in that currency, else converted at RATES with
"12.00 EUR" at the end of the note), running totals, pages, ranges, transfers.
"""

from __future__ import annotations

import json
import re
import uuid
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from aiohttp import web
from aiohttp.test_utils import TestServer

from expenses_bot import signing
from expenses_bot.periods import TZ, today_local

SECRET = "fake-budget-secret-0123456789abcdef0123"
PREFIX = "/api/internal/budget-bot"

DEFAULT_CATEGORIES = [
    "Food",
    "Eating out",
    "Housing",
    "Utilities",
    "Transport",
    "Health",
    "Shopping",
    "Fun",
    "Subscriptions",
    "Travel",
    "Gifts",
    "Education",
    "Other",
]
DEFAULT_INCOME = ["Salary", "Side income", "Interest", "Refunds", "Other income"]

# CZK for one unit, standing in for ČNB's rates.
RATES = {"EUR": Decimal("25.20"), "USD": Decimal("23.00")}
_ORIGINAL = re.compile(r"(?:^| · )(\d{1,13})\.(\d{2}) ([A-Z]{3})$")


@dataclass
class Txn:
    id: str
    amount_minor: int  # signed, like Budget: negative = spent
    category_id: str | None
    note: str
    occurred_on: date
    created_at: datetime
    currency: str = "CZK"
    owner: str = "owner"
    account_id: str | None = None  # None: the main account
    transfer_id: str | None = None


@dataclass
class Account:
    id: str
    name: str
    currency: str = "CZK"
    kind: str = "bank"


def split_original(note: str, currency: str) -> tuple[str, dict[str, Any] | None]:
    m = _ORIGINAL.search(note)
    if not m or m[3] == currency:
        return note, None
    return note[: m.start()], {"amountMinor": int(m[1]) * 100 + int(m[2]), "currency": m[3]}


def with_original(note: str, original: dict[str, Any] | None) -> str:
    if not original:
        return note
    minor = original["amountMinor"]
    suffix = f"{minor // 100}.{minor % 100:02d} {original['currency']}"
    return f"{note} · {suffix}" if note else suffix


@dataclass
class FakeBudget:
    categories: dict[str, str] = field(default_factory=dict)  # id -> name
    account_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    currency: str = "CZK"
    txns: list[Txn] = field(default_factory=list)
    calls: list[dict[str, Any]] = field(default_factory=list)
    beats: list[dict[str, Any]] = field(default_factory=list)
    # path -> (status, body): answer this instead (e.g. to simulate an outage)
    fail: dict[str, tuple[int, dict[str, Any]]] = field(default_factory=dict)
    unsigned: int = 0
    # GET /subscriptions answers this as is (Budget's recurring expenses; set by tests).
    recurring: dict[str, Any] | None = None
    # Monthly limits by category name (minor units); writes answer with the limit, GET /limits lists them.
    limits: dict[str, int] = field(default_factory=dict)
    # GET /tips/due answers this (set by tests); acked days land in tips_acks.
    tips_due: dict[str, Any] = field(default_factory=lambda: {"due": False, "date": None, "label": "", "shift": None})
    tips_acks: list[str] = field(default_factory=list)
    income: dict[str, str] = field(default_factory=dict)  # income categories: id -> name
    # Accounts besides the main one (add_account); all open.
    extra_accounts: list[Account] = field(default_factory=list)
    # False: ČNB unreachable, nothing converts (no_rate).
    rates_up: bool = True

    def __post_init__(self) -> None:
        if not self.categories:
            self.categories = {str(uuid.uuid4()): name for name in DEFAULT_CATEGORIES}
        if not self.income:
            self.income = {str(uuid.uuid4()): name for name in DEFAULT_INCOME}

    # --- helpers for tests ---------------------------------------------------------

    def tips_category(self) -> str:
        """Budget's income category "Tips", made on first use (kept apart from the expense picker)."""
        for cid, name in self.income.items():
            if name == "Tips":
                return cid
        cid = str(uuid.uuid4())
        self.income[cid] = "Tips"
        return cid

    def tips(self) -> list[Txn]:
        tips = self.tips_category()
        return [t for t in self.txns if t.category_id == tips]

    def category_id(self, name: str) -> str:
        return next(cid for cid, n in {**self.categories, **self.income}.items() if n.casefold() == name.casefold())

    def add_account(self, name: str, currency: str = "CZK", kind: str = "bank") -> Account:
        account = Account(str(uuid.uuid4()), name, currency, kind)
        self.extra_accounts.append(account)
        return account

    def accounts(self) -> list[Account]:
        return [Account(self.account_id, "Main account", self.currency, "bank"), *self.extra_accounts]

    def account(self, account_id: str | None) -> Account:
        return next(a for a in self.accounts() if a.id == (account_id or self.account_id))

    def balance(self, account_id: str) -> int:
        return sum(t.amount_minor for t in self.txns if (t.account_id or self.account_id) == account_id)

    def add(
        self,
        amount_minor: int,
        category: str | None = None,
        note: str = "",
        *,
        at: datetime | None = None,
        on: date | None = None,
        currency: str = "CZK",
        owner: str = "owner",
    ) -> Txn:
        """An expense as if typed in Budget (amount_minor positive = spent)."""
        at = at or datetime.now(UTC)
        txn = Txn(
            id=str(uuid.uuid4()),
            amount_minor=-amount_minor,
            category_id=self.category_id(category) if category else None,
            note=note,
            occurred_on=on or at.astimezone(TZ).date(),
            created_at=at,
            currency=currency,
            owner=owner,
        )
        self.txns.append(txn)
        return txn

    def entries(self) -> list[Txn]:
        return [t for t in self.txns if t.owner == "owner" and t.transfer_id is None]

    def expenses(self) -> list[Txn]:
        return [t for t in self.entries() if t.amount_minor < 0]

    def find(self, txn_id: str) -> Txn | None:
        return next((t for t in self.entries() if t.id == txn_id), None)

    def convert(self, minor: int, currency: str, to: str) -> int:
        if currency == to:
            return minor
        if not self.rates_up or currency not in RATES or to != "CZK":
            raise Refused(422, "no_rate", f"There's no ČNB rate for {currency} right now. Try again later, or send the amount in {to}.")
        return int((Decimal(minor) * RATES[currency]).quantize(Decimal(1), rounding=ROUND_HALF_UP))

    # --- JSON shapes -------------------------------------------------------------

    def expense_json(self, t: Txn) -> dict[str, Any]:
        note, original = split_original(t.note, t.currency)
        names = {**self.categories, **self.income}
        return {
            "id": t.id,
            "kind": "income" if t.amount_minor > 0 else "expense",
            "amountMinor": abs(t.amount_minor),
            "currency": t.currency,
            "categoryId": t.category_id,
            "categoryName": names.get(t.category_id) if t.category_id else None,
            "note": note,
            "original": original,
            "occurredOn": t.occurred_on.isoformat(),
            "recordedAt": t.created_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
            "accountId": t.account_id or self.account_id,
            "accountName": self.account(t.account_id).name,
        }

    def counted(self, t: Txn) -> tuple[str, int]:
        """(currency, signed minor) a transaction counts with in totals: converted to CZK when there's a rate."""
        if t.currency in RATES and self.rates_up:
            return "CZK", self.convert(t.amount_minor, t.currency, "CZK")
        return t.currency, t.amount_minor

    def net_totals(self, txns: list[Txn]) -> tuple[dict[str, int], dict[str, int]]:
        """(spent, received) per currency, each category netted first (Budget's lib/net.ts)."""
        nets: dict[tuple[str, str], int] = {}
        for t in txns:
            currency, minor = self.counted(t)
            key = (currency, t.category_id or ("none:in" if minor > 0 else "none:out"))
            nets[key] = nets.get(key, 0) + minor
        spent: dict[str, int] = {}
        received: dict[str, int] = {}
        for (currency, _), net in nets.items():
            if net < 0:
                spent[currency] = spent.get(currency, 0) - net
            elif net > 0:
                received[currency] = received.get(currency, 0) + net
        return spent, received

    def range_json(self, t: Txn) -> dict[str, Any]:
        """A range item: the expense, its top-level category (categories here are flat) and its CZK amount."""
        currency, minor = self.counted(t)
        names = {**self.categories, **self.income}
        base = abs(minor) if currency == "CZK" else None
        return {**self.expense_json(t), "groupId": t.category_id, "groupName": names.get(t.category_id) if t.category_id else None, "baseAmountMinor": base}

    def totals(self) -> dict[str, Any]:
        today = today_local()
        month = [t for t in self.entries() if (t.occurred_on.year, t.occurred_on.month) == (today.year, today.month)]
        spent, income = self.net_totals(month)
        day, _ = self.net_totals([t for t in month if t.occurred_on == today])
        return {"today": today.isoformat(), "month": f"{today:%Y-%m}", "day": day, "monthTotals": spent, "monthIncome": income}

    def limit_json(self, category_id: str, month: tuple[int, int]) -> dict[str, Any] | None:
        name = self.categories.get(category_id)
        cap = next((v for k, v in self.limits.items() if name and k.casefold() == name.casefold()), None)
        if cap is None:
            return None
        spent = sum(
            -t.amount_minor
            for t in self.expenses()
            if t.category_id == category_id and t.currency == self.currency and (t.occurred_on.year, t.occurred_on.month) == month
        )
        status = "over" if spent >= cap else "near" if spent * 100 >= cap * 90 else "ok"
        return {
            "categoryId": category_id,
            "name": name,
            "limitMinor": cap,
            "spentMinor": spent,
            "leftMinor": cap - spent,
            "percent": min(999, spent * 100 // cap),
            "status": status,
            "paceMinor": None,
            "currency": self.currency,
            "month": f"{month[0]:04d}-{month[1]:02d}",
        }

    def saved(self, t: Txn) -> dict[str, Any]:
        limit = (
            self.limit_json(t.category_id, (t.occurred_on.year, t.occurred_on.month))
            if t.category_id and t.currency == self.currency and t.amount_minor < 0
            else None
        )
        return {"expense": self.expense_json(t), "totals": self.totals(), "limit": limit}

    def ranked_categories(self, kind: str = "expense") -> list[dict[str, Any]]:
        since = today_local() - timedelta(days=90)
        uses: dict[str, int] = {}
        last: dict[str, datetime] = {}
        for t in self.entries():
            if t.category_id and t.occurred_on >= since:
                uses[t.category_id] = uses.get(t.category_id, 0) + 1
                last[t.category_id] = max(last.get(t.category_id, t.created_at), t.created_at)
        epoch = datetime(1970, 1, 1, tzinfo=UTC)
        pool = self.income if kind == "income" else self.categories
        order = sorted(
            pool.items(),
            key=lambda kv: (-uses.get(kv[0], 0), -(last.get(kv[0], epoch).timestamp()), kv[1]),
        )
        return [{"id": cid, "name": name, "parentId": None, "parentName": None, "color": "slate", "uses": uses.get(cid, 0)} for cid, name in order]

    # --- quick add (a small model of Budget's parser) ------------------------------

    def parse(self, text: str, kind: str = "expense") -> tuple[int, str | None, str, date]:
        words = text.split()
        amount = round(float(words[0].replace(",", ".")) * 100)
        rest = words[1:]
        day = today_local()
        if rest and rest[-1].lower() == "yesterday":
            day -= timedelta(days=1)
            rest = rest[:-1]
        category = None
        if rest:
            first = rest[0].casefold()
            pool = self.income if kind == "income" else self.categories
            for cid, name in pool.items():
                if name.casefold() == first or (len(first) >= 3 and name.casefold().startswith(first)):
                    category, rest = cid, rest[1:]
                    break
        return amount, category, " ".join(rest), day

    def learned(self, note: str, kind: str = "expense") -> str | None:
        if not note:
            return None
        counts: dict[str, int] = {}
        for t in self.entries():
            if (t.amount_minor > 0) != (kind == "income"):
                continue
            if t.category_id and split_original(t.note, t.currency)[0].casefold() == note.casefold():
                counts[t.category_id] = counts.get(t.category_id, 0) + 1
        return max(counts, key=lambda k: counts[k]) if counts else None

    def place(self, amount: int, currency: str | None) -> tuple[Account, int, dict[str, Any] | None]:
        """Like the web app: an account in that currency, else the main one, converted."""
        main = self.account(None)
        if not currency or currency == main.currency:
            return main, amount, None
        other = next((a for a in self.accounts() if a.currency == currency), None)
        if other is not None:
            return other, amount, None
        return main, self.convert(amount, currency, main.currency), {"amountMinor": amount, "currency": currency}

    def create(
        self, amount: int, category_id: str | None, note: str, day: date | None = None, *, currency: str | None = None, kind: str = "expense"
    ) -> Txn:
        account, minor, original = self.place(amount, currency)
        now = datetime.now(UTC)
        signed = minor if kind == "income" else -minor
        txn = Txn(str(uuid.uuid4()), signed, category_id, with_original(note, original), day or today_local(), now, account.currency)
        txn.account_id = None if account.id == self.account_id else account.id
        self.txns.append(txn)
        return txn

    def transfer_json(self, transfer_id: str) -> dict[str, Any]:
        legs = [t for t in self.txns if t.transfer_id == transfer_id]
        out = next(t for t in legs if t.amount_minor < 0)
        into = next(t for t in legs if t.amount_minor > 0)

        def side(t: Txn) -> dict[str, Any]:
            a = self.account(t.account_id)
            return {"id": a.id, "name": a.name, "currency": a.currency, "balanceMinor": self.balance(a.id)}

        return {
            "id": transfer_id,
            "amountMinor": into.amount_minor,
            "currency": into.currency,
            "occurredOn": into.occurred_on.isoformat(),
            "recordedAt": into.created_at.astimezone(UTC).isoformat().replace("+00:00", "Z"),
            "note": "",
            "from": side(out),
            "to": side(into),
        }

    def find_account(self, word: str) -> Account | None:
        w = word.casefold()
        return next((a for a in self.accounts() if a.name.casefold().startswith(w) or a.kind == w), None)

    def transfer(self, body: dict[str, Any]) -> dict[str, Any]:
        accounts = {a.id: a for a in self.accounts()}

        def resolve(id_key: str, word_key: str) -> Account | None | bool:
            if body.get(id_key):
                if body[id_key] not in accounts:
                    raise Refused(422, "no_account", "That account doesn't exist any more.")
                return accounts[body[id_key]]
            if body.get(word_key):
                return self.find_account(body[word_key])
            return False  # not given

        source = resolve("fromAccountId", "from")
        if source is None:
            raise Refused(422, "no_account", f"No account matches “{body['from']}”.")
        source = source or self.account(None)
        if body.get("currency") and body["currency"] != source.currency:
            raise Refused(422, "currency", f"{source.name} is in {source.currency}: send the amount in {source.currency}.")
        target = resolve("toAccountId", "to")
        if not target:
            candidates = [a for a in self.accounts() if a.id != source.id and a.currency == source.currency]
            if not candidates:
                raise Refused(422, "no_account", f"Add a second account in {source.currency} in Budget first.")

            def short(a: Account) -> dict[str, Any]:
                return {"id": a.id, "name": a.name, "currency": a.currency, "balanceMinor": self.balance(a.id)}

            return {
                "status": "needs_account",
                "draft": {
                    "amountMinor": body["amountMinor"],
                    "currency": source.currency,
                    "from": short(source),
                    "accounts": [short(a) for a in candidates],
                    "unmatched": body.get("to") if target is None else None,
                },
            }
        if target.id == source.id:
            raise Refused(422, "same_account", "Pick two different accounts.")
        if target.currency != source.currency:
            raise Refused(422, "rejected", "Transfers work between accounts in the same currency.")
        transfer_id = str(uuid.uuid4())
        now = datetime.now(UTC)
        for account, sign in ((source, -1), (target, 1)):
            leg = Txn(str(uuid.uuid4()), sign * body["amountMinor"], None, "", today_local(), now, account.currency)
            leg.account_id = None if account.id == self.account_id else account.id
            leg.transfer_id = transfer_id
            self.txns.append(leg)
        return {"status": "created", "transfer": self.transfer_json(transfer_id)}

    # --- HTTP ----------------------------------------------------------------------

    async def handle(self, request: web.Request) -> web.Response:
        body = await request.text()
        lowered = {k.lower(): v for k, v in request.headers.items()}
        ok = signing.verify(SECRET, lowered, request.method, request.raw_path, body)
        payload = json.loads(body) if body else None
        self.calls.append({"method": request.method, "path": request.path, "query": dict(request.query), "body": payload})
        if not ok:
            self.unsigned += 1
            return web.json_response({"error": "unauthorized"}, status=401)
        path = request.path.removeprefix(PREFIX)
        if path in self.fail:
            status, reply = self.fail[path]
            return web.json_response(reply, status=status)
        try:
            result = self.route(request.method, path, dict(request.query), payload)
            if result is None:  # like Next for a route it doesn't have: 404, no JSON
                return web.Response(status=404, text="This page could not be found.")
            return web.json_response(result)
        except Gone as exc:
            return web.json_response({"error": "gone", "message": str(exc) or "That expense doesn't exist any more."}, status=404)
        except Refused as exc:
            return web.json_response({"error": exc.code, "message": str(exc)}, status=exc.status)

    def route(self, method: str, path: str, query: dict[str, str], body: Any) -> Any:
        if (method, path) == ("GET", "/setup"):
            return {
                "timezone": "Europe/Prague",
                "today": today_local().isoformat(),
                "defaultAccountId": self.account_id,
                "currency": self.currency,
                "accounts": [
                    {"id": a.id, "name": a.name, "kind": a.kind, "currency": a.currency, "balanceMinor": self.balance(a.id)}
                    for a in self.accounts()
                ],
                "categories": self.ranked_categories(),
                "incomeCategories": self.ranked_categories("income"),
            }
        if (method, path) == ("POST", "/expenses/quick"):
            kind = body.get("kind", "expense")
            try:
                amount, category, note, day = self.parse(body["text"], kind)
            except (ValueError, IndexError):
                raise Refused(400, "invalid_input", "Start with an amount, e.g. “250 food lunch”.") from None
            category = category or self.learned(note, kind)
            if category is None and body.get("requireCategory", True):
                currency = body.get("currency") or self.currency
                return {"status": "needs_category", "draft": {"kind": kind, "amountMinor": amount, "note": note, "occurredOn": day.isoformat(), "currency": currency}}
            txn = self.create(amount, category, note, day, currency=body.get("currency"), kind=kind)
            return {"status": "created", "matchedBy": "name", **self.saved(txn)}
        if (method, path) == ("POST", "/expenses"):
            kind = body.get("kind", "expense")
            pool = self.income if kind == "income" else self.categories
            if body.get("categoryId") and body["categoryId"] not in pool:
                raise Refused(422, "no_category", "That category doesn't exist any more.")
            day = date.fromisoformat(body["occurredOn"]) if body.get("occurredOn") else None
            txn = self.create(body["amountMinor"], body.get("categoryId"), body.get("note", ""), day, currency=body.get("currency"), kind=kind)
            return self.saved(txn)
        if (method, path) == ("GET", "/expense"):
            return self.saved(self.require(query["id"]))
        if (method, path) == ("POST", "/expense/update"):
            txn = self.require(body["id"])
            sign = 1 if txn.amount_minor > 0 else -1
            note, original = split_original(txn.note, txn.currency)
            if "categoryId" in body:
                pool = self.income if sign > 0 else self.categories
                if body["categoryId"] and body["categoryId"] not in pool:
                    raise Refused(422, "no_category", "Pick an income category." if sign > 0 else "Pick a spending category.")
                txn.category_id = body["categoryId"]
            if "amountMinor" in body:
                typed = body.get("currency") or (original or {}).get("currency") or txn.currency
                if typed == txn.currency:
                    txn.amount_minor, original = sign * body["amountMinor"], None
                else:
                    txn.amount_minor = sign * self.convert(body["amountMinor"], typed, txn.currency)
                    original = {"amountMinor": body["amountMinor"], "currency": typed}
            if "note" in body:
                note = body["note"]
            txn.note = with_original(note, original)
            return self.saved(txn)
        if (method, path) == ("POST", "/expense/delete"):
            txn = self.require(body["id"])
            self.txns.remove(txn)
            return self.saved(txn)
        if (method, path) == ("GET", "/expenses/recent"):
            rows = sorted(self.expenses(), key=lambda t: (t.occurred_on, t.created_at), reverse=True)
            limit, offset = int(query.get("limit", 8)), int(query.get("offset", 0))
            return {"items": [self.expense_json(t) for t in rows[offset : offset + limit]], "total": len(rows)}
        if (method, path) == ("GET", "/expenses/range"):
            first, last = date.fromisoformat(query["from"]), date.fromisoformat(query["to"])
            pool = self.entries() if query.get("entries") == "all" else self.expenses()
            rows = sorted((t for t in pool if first <= t.occurred_on <= last), key=lambda t: (t.occurred_on, t.created_at))
            return {"items": [self.range_json(t) for t in rows], "truncated": False, "baseCurrency": "CZK"}
        if (method, path) == ("POST", "/transfer"):
            return self.transfer(body)
        if (method, path) == ("POST", "/transfer/undo"):
            if not any(t.transfer_id == body["id"] for t in self.txns):
                raise Gone("That transfer doesn't exist any more.")
            before = self.transfer_json(body["id"])
            self.txns = [t for t in self.txns if t.transfer_id != body["id"]]
            for side in ("from", "to"):
                before[side]["balanceMinor"] = self.balance(before[side]["id"])
            return {"transfer": before}
        if (method, path) == ("GET", "/tips/due"):
            return self.tips_due
        if (method, path) == ("POST", "/tips/ack"):
            self.tips_acks.append(body["date"])
            return {"acked": 1}
        if (method, path) == ("POST", "/tips"):
            tips = self.tips_category()
            day = date.fromisoformat(body["date"])
            txn = Txn(str(uuid.uuid4()), body["amountMinor"], tips, "Tips", day, datetime.now(UTC), self.currency)
            self.txns.append(txn)
            month = sum(t.amount_minor for t in self.txns if t.category_id == tips and (t.occurred_on.year, t.occurred_on.month) == (day.year, day.month))
            return {"id": txn.id, "date": body["date"], "label": f"{day:%a} {day.day} {day:%b}", "amountMinor": body["amountMinor"], "currency": self.currency, "monthMinor": month, "month": f"{day:%Y-%m}"}
        if (method, path) == ("POST", "/tips/undo"):
            txn = next((t for t in self.tips() if t.id == body["id"]), None)
            if txn is None:
                raise Gone()
            self.txns.remove(txn)
            return {"deleted": True}
        if (method, path) == ("POST", "/heartbeat"):
            self.beats.append(body)
            return {"ok": True}
        if (method, path) == ("GET", "/limits"):
            today = today_local()
            items = [x for cid in self.categories if (x := self.limit_json(cid, (today.year, today.month)))]
            items.sort(key=lambda x: (-x["spentMinor"] / x["limitMinor"], x["name"]))
            return {"month": f"{today:%Y-%m}", "today": today.isoformat(), "currency": self.currency, "items": items, "url": "http://web:3000/app/budget/limits"}
        if (method, path) == ("GET", "/subscriptions"):
            empty = {"items": [], "subscriptions": [], "allRecurring": [], "url": "http://web:3000/app/budget/subscriptions"}
            return {"today": today_local().isoformat(), "currency": self.currency, **(self.recurring or empty)}
        return None

    def require(self, txn_id: str) -> Txn:
        txn = self.find(txn_id)
        if txn is None:
            raise Gone()
        return txn

    async def start(self) -> TestServer:
        app = web.Application()
        app.router.add_route("*", "/{tail:.*}", self.handle)
        server = TestServer(app)
        await server.start_server()
        return server


class Gone(Exception):
    pass


class Refused(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
