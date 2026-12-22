"""Receipt photos through the web app: POST receipt reads one photo into a draft.

The bot never holds an AI key: it sends the photo to anwar.os, which asks Claude
(src/modules/budget/receipts) and answers with what it read. Nothing is saved there:
the bot shows its usual category picker and saves on the owner's tap (POST expenses,
like a typed entry). The photo is not stored anywhere (it lives in memory for one call).

POST warranty is "🛡 Add warranty" on the saved card: a purchase in Warranties linked
to that expense, with the photo (downloaded from Telegram again, only on that tap)
kept in Files as its receipt.

Kept apart from api.py so the receipt call stays one self-contained piece; it uses
the same signed transport and session as BudgetApi, with a longer timeout.
"""

from __future__ import annotations

import base64
import json
from dataclasses import dataclass
from datetime import date
from typing import Any

import aiohttp
from yarl import URL

from .api import PREFIX, ApiError, ApiUnreachable, BudgetApi
from .signing import signed_headers

# Reading a photo is one model call: give it longer than the API's usual 20 s.
RECEIPT_TIMEOUT = aiohttp.ClientTimeout(total=75, connect=5)


@dataclass(frozen=True)
class ReceiptDraft:
    """What the web app read from the photo. amount_minor is positive (spent), in `currency`."""

    amount_minor: int
    currency: str
    merchant: str | None
    summary: str | None
    note: str
    occurred_on: date
    date_assumed: bool
    category_id: str | None
    category_name: str | None

    @classmethod
    def parse(cls, data: dict[str, Any]) -> ReceiptDraft:
        return cls(
            amount_minor=int(data["amountMinor"]),
            currency=data["currency"],
            merchant=data.get("merchant") or None,
            summary=data.get("summary") or None,
            note=data.get("note") or "",
            occurred_on=date.fromisoformat(data["occurredOn"]),
            date_assumed=bool(data.get("dateAssumed")),
            category_id=data.get("categoryId"),
            category_name=data.get("categoryName"),
        )


@dataclass(frozen=True)
class NotRead:
    """The photo isn't a receipt, or its total couldn't be found."""

    reason: str  # "not_receipt" | "no_total"
    message: str


async def _post(api: BudgetApi, path: str, payload: Any) -> Any:
    path_and_query = PREFIX + path
    body = json.dumps(payload, separators=(",", ":"))
    headers = signed_headers(api._secret, "POST", path_and_query, body)  # noqa: SLF001 (same package)
    headers["content-type"] = "application/json"
    url = URL(api.base_url + path_and_query, encoded=True)
    try:
        async with api._client().post(url, data=body.encode("utf-8"), headers=headers, timeout=RECEIPT_TIMEOUT) as resp:  # noqa: SLF001
            status, text = resp.status, await resp.text()
    except (aiohttp.ClientError, TimeoutError, OSError) as exc:
        raise ApiUnreachable(f"POST {path}: {type(exc).__name__}: {exc}") from exc
    try:
        data = json.loads(text) if text else None
    except ValueError:
        data = None
    if status >= 400:
        code = data.get("error", "error") if isinstance(data, dict) else "error"
        message = data.get("message") if isinstance(data, dict) else None
        raise ApiError(status, code, message)
    return data


async def read_receipt(api: BudgetApi, photo: bytes) -> ReceiptDraft | NotRead:
    """Sends the photo to anwar.os to be read. Raises ApiError (e.g. 503 ai_disabled) / ApiUnreachable."""
    data = await _post(api, "/receipt", {"image": base64.b64encode(photo).decode("ascii")})
    if data.get("status") == "ok":
        return ReceiptDraft.parse(data["draft"])
    return NotRead(data.get("status") or "not_receipt", data.get("message") or "That doesn't look like a receipt.")


async def add_warranty(
    api: BudgetApi,
    transaction_id: str,
    *,
    name: str | None,
    shop: str | None,
    price: tuple[int, str] | None,
    photo: bytes | None,
) -> dict[str, Any]:
    """Adds the purchase in Warranties for a saved expense: {"id", "name", "created", "endsOn", "endsLabel",
    "months", "photoSaved", "photoError", "url"}. A second call for the same expense returns the same purchase
    (created False). Raises ApiError (404 gone: the expense was deleted) / ApiUnreachable."""
    payload: dict[str, Any] = {"transactionId": transaction_id}
    if name:
        payload["name"] = name[:200]
    if shop:
        payload["shop"] = shop[:200]
    if price is not None:
        payload["price"] = {"minor": price[0], "currency": price[1]}
    if photo:
        payload["image"] = base64.b64encode(photo).decode("ascii")
    return await _post(api, "/warranty", payload)
