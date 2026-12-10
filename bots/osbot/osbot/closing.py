"""The closing checklist: the note "Закрытие смены" as tick buttons, at 22:20 on a work day.

The web app decides when it is due (GET closing/due): from 22:20 on a day with a
Work event in the calendar, once (closing/ack, which also clears the note's
ticks so every shift starts from an empty list). Each item is a button; a tap
ticks it in the note itself (closing/toggle) and the card is redrawn from what
the web app answers, so the chat and the app show the same list. /closing shows
the list on demand.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

ITEM_MAX = 48


class ClosingCb(CallbackData, prefix="cl"):
    """t = tick / untick the item on note line `line` (list of day `d`) | r = refresh |
    s = ↺ Start over (asks first) | S = yes, clear every tick."""

    action: str
    line: int = 0
    d: str = ""


def closing_text(card: dict[str, Any]) -> str:
    if not card.get("ready"):
        return f"🧹 <b>Closing</b>\n{esc(card.get('hint') or 'No checklist yet.')}"
    done, total = int(card.get("done") or 0), int(card.get("total") or 0)
    head = f"🧹 <b>Closing · {esc(card['label'])}</b>"
    shift = card.get("shift")
    sub = esc(shift["title"]) if shift else "No shift today"
    lines = [head, f"<i>{sub} · {done} of {total} done</i>"]
    if total and done == total:
        lines.append("✅ All done. Good night!")
    else:
        lines.append("<i>Tap an item when it's done.</i>")
    return "\n".join(lines)


def closing_keyboard(card: dict[str, Any], *, confirm_reset: bool = False) -> InlineKeyboardMarkup:
    """One button per item, then Open note · Refresh, and ↺ Start over once something is ticked.

    confirm_reset: the Start over row asks "Clear every tick?" instead (a second tap does it).
    """
    day = card.get("date") or ""
    rows = [
        [
            InlineKeyboardButton(
                text=f"{'✅' if item.get('done') else '⬜'} {truncate(item.get('text') or '…', ITEM_MAX)}",
                callback_data=ClosingCb(action="t", line=int(item["line"]), d=day).pack(),
            )
        ]
        for item in card.get("items") or []
    ]
    tail = [InlineKeyboardButton(text="🔄 Refresh", callback_data=ClosingCb(action="r", d=day).pack())]
    link = url_button("↗ Open note", card.get("url"))
    if link:
        tail.insert(0, link)
    rows.append(tail)
    if confirm_reset:
        rows.append(
            [
                InlineKeyboardButton(text="↺ Yes, clear every tick", callback_data=ClosingCb(action="S", d=day).pack()),
                InlineKeyboardButton(text="✖ Keep", callback_data=ClosingCb(action="r", d=day).pack()),
            ]
        )
    elif int(card.get("done") or 0) > 0:
        rows.append([InlineKeyboardButton(text="↺ Start over", callback_data=ClosingCb(action="s", d=day).pack())])
    return InlineKeyboardMarkup(inline_keyboard=rows)


@dataclass
class ClosingMemory:
    sent_date: str | None = None


async def closing_once(bot: Any, api: Any, chat_id: int, memory: ClosingMemory | None = None) -> bool:
    """Sends the fresh list when the web app says it is due, then acks it. True when sent."""
    memory = memory if memory is not None else ClosingMemory()
    try:
        due = await api.closing_due()
    except Exception:
        log.warning("could not ask whether the closing list is due", exc_info=True)
        return False
    day, card = due.get("date"), due.get("card")
    if not due.get("due") or not card or not day or memory.sent_date == day:
        return False
    try:
        await send_card(bot, chat_id, closing_text(card), closing_keyboard(card))
    except Exception:
        log.warning("could not send the closing list", exc_info=True)
        return False  # not acked: tried again next minute, inside its window
    memory.sent_date = day
    try:
        await api.ack_closing(day)
    except Exception:
        log.warning("could not ack the closing list", exc_info=True)
    return True


def closing_task(bot: Any, api: Any, chat_id: int, memory: ClosingMemory) -> asyncio.Task:
    return asyncio.create_task(every_minute(lambda: closing_once(bot, api, chat_id, memory), name="closing"), name="closing")
