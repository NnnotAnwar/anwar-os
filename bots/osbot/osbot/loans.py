"""Lent & borrowed: a reminder when something lent (or borrowed) should come back.

Once a minute the bot asks the web app which reminder cards are due. The web
app owns the schedule (src/modules/loans/lib/reminders.ts): at 10:00 in the
owner's time zone on the agreed return day, or N days after it changed hands
(default 14); after ⏰ 1 week, once more that day. A card the bot missed while
it was down comes late, once (within a week). Each card is sent, then
acknowledged, so it goes out once also across restarts (osbot_deliveries, kind
"loan").

A card: "🤝 <b>Drill</b> · lent to Petr 14 days ago" with ✓ Returned (with
↩ Undo), ⏰ 1 week and ↗ Open.

Adding one is quick capture's job (handlers/capture.py): /lent Petr drill,
/borrowed Anna 500 czk, or 🤝 Lent / ↩ Borrowed under "Save this to…" (a voice
transcript too). Also the 🤝 line of the weekly review.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, plural, truncate
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)


class LoanCb(CallbackData, prefix="ln"):
    """r = ✓ Returned loan `id` | w = ⏰ remind again in a week | u = ↩ Undo a Returned."""

    action: str
    id: str


def _ago(days: int) -> str:
    return "today" if days <= 0 else "yesterday" if days == 1 else f"{days} days ago"


def loan_text(item: dict[str, Any]) -> str:
    """🤝 <b>Drill</b> · lent to Petr 14 days ago, then the agreed day, the money and the note."""
    lent = item.get("direction") != "borrowed"
    emoji = "🤝" if lent else "↩"
    who = esc(truncate(item.get("name") or "", 60))
    since = _ago(int(item.get("daysOut") or 0))
    verb = f"lent to {who}" if lent else f"borrowed from {who}"
    lines = [f"{emoji} <b>{esc(truncate(item['title'], 60))}</b> · {verb} {since}"]
    context: list[str] = []
    expected = item.get("expectedLabel")
    overdue = item.get("overdueDays")
    if expected:
        if overdue:
            context.append(f"Was due back {esc(expected)} ({plural(int(overdue), 'day')} ago)")
        else:
            context.append(f"Due back today, {esc(expected)}" if overdue == 0 else f"Due back {esc(expected)}")
    else:
        context.append("Still out?" if lent else "Still have it?")
    if item.get("late"):
        context.append(f"Meant for {esc(item.get('sendLabel') or '')}; I was offline then.")
    lines.append(f"<i>{' · '.join(context)}</i>")
    if item.get("balance"):
        lines.append(esc(item["balance"]))
    note = (item.get("note") or "").strip()
    if note:
        lines.append(esc(truncate(" ".join(note.split()), 200)))
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def loan_keyboard(item: dict[str, Any]) -> InlineKeyboardMarkup:
    """✓ Returned · ⏰ 1 week, then ↗ Open."""
    item_id = item["id"]
    rows = [[_button("✓ Returned", LoanCb(action="r", id=item_id)), _button("⏰ 1 week", LoanCb(action="w", id=item_id))]]
    link = url_button("↗ Open", item.get("url"))
    if link:
        rows.append([link])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def returned_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup:
    """After ✓ Returned: ↩ Undo and ↗ Open."""
    row = [_button("↩ Undo", LoanCb(action="u", id=data["id"]))]
    link = url_button("↗ Open", data.get("url"))
    if link:
        row.append(link)
    return InlineKeyboardMarkup(inline_keyboard=[row])


def card_head(text: str) -> str:
    """The card without the note a button added below it (after a blank line)."""
    return text.split("\n\n", 1)[0]


def returned_note() -> str:
    return "<i>✓ Returned today</i>"


def snoozed_note(data: dict[str, Any]) -> str:
    """"⏰ I'll ask again on 29 Dec at 10:00"."""
    return f"<i>⏰ I'll ask again on {esc(data.get('label') or '')} at {esc(data.get('time') or '10:00')}</i>"


def undone_note() -> str:
    return "<i>↩ Undone · still out</i>"


def _things(n: int) -> str:
    return "1 thing" if n == 1 else f"{n} things"


def loans_line(summary: dict[str, Any] | None) -> list[str]:
    """["", "🤝 3 things lent out (1 overdue) · 1 borrowed"], or [] with nothing out."""
    if not summary:
        return []
    parts = []
    for direction, word in (("lent", "lent out"), ("borrowed", "borrowed")):
        counts = summary.get(direction) or {}
        count = int(counts.get("count") or 0)
        if not count:
            continue
        overdue = int(counts.get("overdue") or 0)
        text = f"{_things(count)} {word}" if not parts else f"{count} {word}"
        parts.append(text + (f" (<b>{overdue} overdue</b>)" if overdue else ""))
    return ["", f"🤝 {' · '.join(parts)}"] if parts else []


async def loans_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None) -> int:
    """Sends the due reminder cards, one per loan, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.loans_due()
    except Exception:
        log.warning("could not fetch due loan reminders", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, loan_text(item), loan_keyboard(item))
        except Exception:
            log.warning("could not send a loan reminder", exc_info=True, extra={"loan_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_loans([key])
        except Exception:
            log.warning("could not ack a loan reminder", exc_info=True, extra={"loan_id": item.get("id")})
    return count


def loans_task(bot: Any, api: Any, chat_id: int) -> asyncio.Task:
    sent: set[str] = set()
    return asyncio.create_task(every_minute(lambda: loans_once(bot, api, chat_id, sent), name="loans"), name="loans")
