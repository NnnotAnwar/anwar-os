"""Price watch: the background run and the price alert cards.

The web app reads each watched product page's price from its structured data
(src/modules/prices). It has no scheduler of its own, so this loop drives it:
every CHECK_EVERY_MINUTES it asks the app to check the pages that are due
(POST prices/check). The app picks a few at most, one per shop, each page
every 6–12 hours with jitter, and backs off from pages that refuse it; it
never works around a block.

Every minute the loop also asks for alert cards (GET prices/alerts/due):
the price dropped, fell to or below the watch's target, or the product is
back in stock (per watch). Each card is sent, then acknowledged, so it goes
out once per new price, also across restarts (osbot_deliveries, kind
"price").

A card: "🏷 Sony WH-1000XM6 · 7 990 Kč (−1 000, lowest so far) · Alza" with
↗ Open (the product page) and ⏸ Stop watching (then ▶ Resume).
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

CHECK_EVERY_MINUTES = 10


class PriceCb(CallbackData, prefix="pr"):
    """s = ⏸ Stop watching watch `id` | r = ▶ Resume it."""

    action: str
    id: str


def price_text(item: dict[str, Any]) -> str:
    """🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč (−1 000, lowest so far) · Alza, then why it came."""
    notes = [n for n in (item.get("deltaLabel"), "lowest so far" if item.get("lowest") and item.get("deltaLabel") else None) if n]
    price = esc(item.get("priceLabel") or "")
    if notes:
        price += f" ({esc(', '.join(notes))})"
    head = f"🏷 <b>{esc(truncate(item.get('title') or '', 80))}</b> · {price}"
    if item.get("shop"):
        head += f" · {esc(item['shop'])}"
    # A drop says it all in the head; the other reasons get a line.
    reason = item.get("reason")
    why = None
    if reason == "target":
        target = item.get("targetLabel")
        why = f"At or below your {esc(target)}" if target else "At or below your target price"
    elif reason == "stock":
        why = "Back in stock"
    return f"{head}\n<i>{why}</i>" if why else head


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def price_keyboard(item: dict[str, Any], *, active: bool = True) -> InlineKeyboardMarkup:
    """↗ Open (the product page) · ⏸ Stop watching, or ▶ Resume once stopped."""
    row = []
    link = url_button("↗ Open", item.get("url"))
    if link:
        row.append(link)
    if active:
        row.append(_button("⏸ Stop watching", PriceCb(action="s", id=item["id"])))
    else:
        row.append(_button("▶ Resume", PriceCb(action="r", id=item["id"])))
    return InlineKeyboardMarkup(inline_keyboard=[row])


def card_head(text: str) -> str:
    """The card without the note a button added below it (after a blank line)."""
    return text.split("\n\n", 1)[0]


STOPPED_NOTE = "<i>⏸ Stopped watching · no more checks or alerts</i>"
RESUMED_NOTE = "<i>▶ Watching again</i>"


async def alerts_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None) -> int:
    """Sends the due alert cards, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.prices_alerts_due()
    except Exception:
        log.warning("could not fetch price alerts", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, price_text(item), price_keyboard(item))
        except Exception:
            log.warning("could not send a price alert", exc_info=True, extra={"watch_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_prices([key])
        except Exception:
            log.warning("could not ack a price alert", exc_info=True, extra={"watch_id": item.get("id")})
    return count


@dataclass
class PricesMemory:
    """When the last background run was asked for (time.monotonic), and the cards sent by this process."""

    checked_at: float | None = None
    sent: set[str] | None = None


async def check_once(api: Any, memory: PricesMemory, clock=time.monotonic) -> bool:
    """Asks the app to check the due pages, every CHECK_EVERY_MINUTES. True when it ran."""
    now = clock()
    if memory.checked_at is not None and now - memory.checked_at < CHECK_EVERY_MINUTES * 60:
        return False
    memory.checked_at = now  # also after a failure: try again next round, not every minute
    try:
        result = await api.prices_check()
    except Exception:
        log.warning("price watch run failed", exc_info=True)
        return False
    if result.get("checked"):
        log.info("price watch run", extra={"checked": result.get("checked"), "due": result.get("due")})
    return True


async def prices_once(bot: Any, api: Any, chat_id: int, memory: PricesMemory, clock=time.monotonic) -> int:
    """One minute: the run when it's time, then the alert cards (from this run or an earlier one)."""
    if memory.sent is None:
        memory.sent = set()
    await check_once(api, memory, clock)
    return await alerts_once(bot, api, chat_id, memory.sent)


def prices_task(bot: Any, api: Any, chat_id: int, memory: PricesMemory | None = None) -> asyncio.Task:
    memory = memory if memory is not None else PricesMemory()
    return asyncio.create_task(every_minute(lambda: prices_once(bot, api, chat_id, memory), name="prices"), name="prices")
