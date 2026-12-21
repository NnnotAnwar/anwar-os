"""Maintenance: reminders for the recurring grown-up chores (STK, boiler service, tax return…).

Once a minute the bot asks the web app which reminder cards are due. The web
app owns the schedule (src/modules/maintenance/lib/reminders.ts): at 10:00 in
the owner's time zone when an item enters its remind window (N days before,
set per item) and on the due day; after ⏰ Snooze, once more on the snooze day.
A card the bot missed while it was down comes late, once (within a week); an
older stage that a newer one replaced is dropped. Each card is sent, then
acknowledged, so it goes out once also across restarts (osbot_deliveries, kind
"maintenance").

A card: "🚗 STK due in 30 days · 24 Dec 2026" with ✓ Done (logs it today and
moves the next due date on, with ↩ Undo), ⏰ 1 week, ⏰ 1 month, ↗ Open and
📱 Open Maintenance (the Mini App, https only).

Also the 🔧 line of the morning brief (due today or overdue) and of the weekly
review (due by the end of next week).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import day_label, esc, iso_day, truncate
from .keyboards import maintenance_app_button, url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

SNOOZE_PERIODS = {"w": "week", "m": "month"}
LINE_SHOWN = 3


class MaintenanceCb(CallbackData, prefix="mt"):
    """d = ✓ Done item `id` | w / m = ⏰ snooze item `id` a week / a month | u = ↩ Undo history entry `id`."""

    action: str
    id: str


def when(item: dict[str, Any]) -> str:
    """"due in 30 days" / "due tomorrow" / "due today" / "overdue by a day" / "overdue by 3 days"."""
    days = int(item.get("daysLeft") or 0)
    if days > 1:
        return f"due in {days} days"
    if days == 1:
        return "due tomorrow"
    if days == 0:
        return "due today"
    return "overdue by a day" if days == -1 else f"overdue by {-days} days"


def maintenance_text(item: dict[str, Any]) -> str:
    """🚗 <b>STK due in 30 days</b> · 24 Dec 2026, then a line of context and the notes."""
    emoji = item.get("emoji") or "🔧"
    head = f"{emoji} <b>{esc(truncate(item['title'], 60))} {when(item)}</b> · {esc(item['dateLabel'])}"
    parts = [esc(item.get("categoryLabel") or ""), esc(item.get("scheduleLabel") or "")]
    if item.get("stage") == "snooze":
        parts.append("⏰ Reminding you again, as asked.")
    elif item.get("late"):
        parts.append(f"Meant for {esc(item.get('sendLabel') or '')}; I was offline then.")
    lines = [head]
    context = " · ".join(p for p in parts if p)
    if context:
        lines.append(f"<i>{context}</i>")
    notes = (item.get("notes") or "").strip()
    if notes:
        lines.append(esc(truncate(" ".join(notes.split()), 200)))
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def maintenance_keyboard(item: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup:
    """✓ Done · ⏰ 1 week · ⏰ 1 month, then ↗ Open and 📱 Open Maintenance."""
    item_id = item["id"]
    rows = [
        [
            _button("✓ Done", MaintenanceCb(action="d", id=item_id)),
            _button("⏰ 1 week", MaintenanceCb(action="w", id=item_id)),
            _button("⏰ 1 month", MaintenanceCb(action="m", id=item_id)),
        ]
    ]
    links = [b for b in (url_button("↗ Open", item.get("url")), maintenance_app_button(app_url)) if b]
    if links:
        rows.append(links)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def done_keyboard(data: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup:
    """After ✓ Done: ↩ Undo (when the app returned the history entry), ↗ Open and 📱 Open Maintenance."""
    row = []
    if data.get("logId"):
        row.append(_button("↩ Undo", MaintenanceCb(action="u", id=data["logId"])))
    link = url_button("↗ Open", data.get("url"))
    if link:
        row.append(link)
    rows = [row] if row else []
    mini_app = maintenance_app_button(app_url)
    if mini_app:
        rows.append([mini_app])
    return InlineKeyboardMarkup(inline_keyboard=rows)


def card_head(text: str) -> str:
    """The card without the note a button added below it (after a blank line)."""
    return text.split("\n\n", 1)[0]


def done_note(data: dict[str, Any]) -> str:
    """"✓ Done · Next: 21 Dec 2027" (or "✓ Done · All done" for a one-off)."""
    return f"<i>✓ Done · {esc(data.get('nextLabel') or '')}</i>"


def snoozed_note(data: dict[str, Any]) -> str:
    """"⏰ Snoozed until 29 Dec · I'll remind you then at 10:00"."""
    return f"<i>⏰ Snoozed until {esc(data.get('label') or '')} · I'll remind you then at {esc(data.get('time') or '10:00')}</i>"


def undone_note(data: dict[str, Any]) -> str:
    """"↩ Undone · due Thu 24 Dec 2026 again", after ↩ Undo put the due date back."""
    day = iso_day(data.get("dueOn"))
    when = f"{day_label(day)} {day.year}" if day else (data.get("dueOn") or "")
    return f"<i>↩ Undone · due {esc(when)} again</i>"


def maintenance_line(summary: dict[str, Any] | None, *, weekly: bool = False) -> list[str]:
    """["", "🔧 Maintenance · 1 overdue · 1 due today: 🚗 STK 20 Nov, 🏠 Boiler 25 Nov"], or [] with nothing due."""
    if not summary or not summary.get("items"):
        return []
    overdue = int(summary.get("overdue") or 0)
    due = int(summary.get("due") or 0)
    counts = []
    if overdue:
        counts.append(f"{overdue} overdue")
    if due:
        counts.append(f"{due} due {'by next Sunday' if weekly else 'today'}")
    items = summary["items"][:LINE_SHOWN]
    names = ", ".join(f"{i.get('emoji') or '🔧'} {esc(truncate(i['title'], 40))} {esc(i.get('dateLabel') or '')}".rstrip() for i in items)
    more = overdue + due - len(items)
    line = f"🔧 <b>Maintenance</b> · {' · '.join(counts)}: {names}" + (f" +{more}" if more > 0 else "")
    return ["", line]


async def maintenance_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None, app_url: str | None = None) -> int:
    """Sends the due reminder cards, one per item, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.maintenance_due()
    except Exception:
        log.warning("could not fetch due maintenance reminders", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, maintenance_text(item), maintenance_keyboard(item, app_url))
        except Exception:
            log.warning("could not send a maintenance reminder", exc_info=True, extra={"item_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_maintenance([key])
        except Exception:
            log.warning("could not ack a maintenance reminder", exc_info=True, extra={"item_id": item.get("id")})
    return count


def maintenance_task(bot: Any, api: Any, chat_id: int, app_url: str | None = None) -> asyncio.Task:
    sent: set[str] = set()
    return asyncio.create_task(
        every_minute(lambda: maintenance_once(bot, api, chat_id, sent, app_url), name="maintenance"), name="maintenance"
    )
