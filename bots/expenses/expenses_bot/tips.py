"""After a shift: "💶 Tips · Thu 11 Dec 2026" at 23:30, and the answer saved as income.

Every minute the bot asks the web app whether the question is due (GET tips/due):
from 23:30 on a work day (a Work event in the calendar that day), once a day,
the web app keeping that across restarts (tips/ack). The prompt is a ForceReply;
its first line names the day, so a reply still lands on the right day after a
restart. A plain amount sent soon after the prompt counts as the answer too
(PENDING_SECONDS), so typing "850" without replying works; "250 coffee" is an
ordinary expense as always. 0 means no tips that day: nothing is saved.

The answer is income in Budget's "Tips" category on the shift's day; the saved
card has ↩ Undo.
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import ForceReply, InlineKeyboardButton, InlineKeyboardMarkup

from .money import format_amount, parse_amount
from html import escape

log = logging.getLogger(__name__)

PROMPT_PREFIX = "💶 Tips · "
PROMPT_DAY_FORMAT = "%a %d %b %Y"
# A bare amount counts as the answer this long after the prompt.
PENDING_SECONDS = 3 * 3600
POLL_SECONDS = 60
ZERO = {"0", "0,00", "0.00", "-", "нет", "no", "none"}


class TipsCb(CallbackData, prefix="tp"):
    """u = undo the tips entry `id`."""

    action: str
    id: str


def prompt_text(day: str, shift: dict[str, Any] | None) -> str:
    when = datetime.strptime(day, "%Y-%m-%d").strftime(PROMPT_DAY_FORMAT)
    lines = [f"<b>{PROMPT_PREFIX}{when}</b>"]
    if shift:
        hours = f" · {shift['from']}–{shift['to']}" if shift.get("from") and shift.get("to") else ""
        lines.append(f"<i>{escape(shift.get('title') or 'Shift')}{hours}</i>")
    lines.append("How much in tips today? Reply with the amount, e.g. <code>850</code> (<code>0</code> if none).")
    return "\n".join(lines)


def prompt_markup() -> ForceReply:
    return ForceReply(force_reply=True, input_field_placeholder="Tips, e.g. 850")


def prompt_day(text: str | None) -> str | None:
    """The day a reply belongs to, read from the prompt it answers ("💶 Tips · Thu 11 Dec 2026")."""
    first = (text or "").split("\n", 1)[0].strip()
    if not first.startswith(PROMPT_PREFIX):
        return None
    try:
        return datetime.strptime(first[len(PROMPT_PREFIX) :].strip(), PROMPT_DAY_FORMAT).date().isoformat()
    except ValueError:
        return None


def answer_amount(text: str | None) -> int | None:
    """Tips in minor units: 0 for "none", None when the text isn't an amount at all."""
    cleaned = " ".join((text or "").lower().replace("kč", "").replace("czk", "").split())
    if cleaned in ZERO:
        return 0
    return parse_amount(cleaned)


def day_label(day: str) -> str:
    return date.fromisoformat(day).strftime("%a %d %b").replace(" 0", " ")


def saved_text(saved: dict[str, Any]) -> str:
    amount = format_amount(int(saved["amountMinor"]), saved["currency"])
    month = format_amount(int(saved["monthMinor"]), saved["currency"])
    month_name = date.fromisoformat(f"{saved['month']}-01").strftime("%B")
    return f"💶 <b>{amount}</b> tips · {escape(saved['label'])}\n<i>{month_name} so far: {month}</i>"


def saved_keyboard(saved: dict[str, Any]) -> InlineKeyboardMarkup:
    return InlineKeyboardMarkup(inline_keyboard=[[InlineKeyboardButton(text="↩ Undo", callback_data=TipsCb(action="u", id=saved["id"]).pack())]])


@dataclass
class TipsMemory:
    """The last prompt sent (day, when), for a bare amount typed without replying; lost on restart."""

    day: str | None = None
    sent_at: float = 0.0
    asked: str | None = None  # the day already asked in this run (if the ack failed)

    def pending(self, now: float | None = None) -> str | None:
        now = time.time() if now is None else now
        return self.day if self.day and now - self.sent_at < PENDING_SECONDS else None

    def answered(self) -> None:
        self.day = None


async def tips_once(bot: Any, api: Any, chat_id: int, memory: TipsMemory) -> bool:
    """Sends the question when the web app says it is due, then acks it. True when sent."""
    try:
        due = await api.tips_due()
    except Exception:
        log.warning("could not ask whether the tips question is due", exc_info=True)
        return False
    day = due.get("date")
    if not due.get("due") or not day or memory.asked == day:
        return False
    try:
        await bot.send_message(chat_id, prompt_text(day, due.get("shift")), reply_markup=prompt_markup())
    except Exception:
        log.warning("could not send the tips question", exc_info=True)
        return False  # not acked: tried again next minute, inside its window
    memory.asked = day
    memory.day = day
    memory.sent_at = time.time()
    try:
        await api.tips_ack(day)
    except Exception:
        log.warning("could not ack the tips question", exc_info=True)
    return True


async def tips_loop(bot: Any, api: Any, chat_id: int, memory: TipsMemory, *, interval: float = POLL_SECONDS) -> None:
    while True:
        await tips_once(bot, api, chat_id, memory)
        await asyncio.sleep(interval)
