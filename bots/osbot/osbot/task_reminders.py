"""Task reminders: a card at a task's due time, with Done, Tomorrow and Snooze.

The web app decides what is due (GET tasks/reminders/due): open tasks whose date
and time, in the owner's zone, have come, each once (tasks/reminders/ack). Done
and Tomorrow go through tasks/action like the task card in /today, each with
↩ Undo; Tomorrow keeps the time, so the reminder comes again the next day.

A snooze is the bot's own business, kept in memory like the calendar's
(snooze.py): a restart forgets it, and the button then says so.
"""

from __future__ import annotations

import asyncio
import logging
from collections import OrderedDict
from datetime import UTC, datetime, timedelta
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import SNOOZE_CHOICES, url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

KEEP_SENT = 100
KEEP_SNOOZED = 50


class TaskReminderCb(CallbackData, prefix="tr"):
    """done | undone (Undo of done) | tmr | due (Undo of tmr: back to `due`) | snz (for `minutes`)."""

    action: str
    id: str
    minutes: int = 0
    due: str = ""


# --- the card -------------------------------------------------------------------


def task_reminder_text(item: dict[str, Any], *, footer: str | None = None) -> str:
    """⏰ title, then "Due now · 20:00" (or "Was due …" when it comes late)."""
    when = item.get("when") or item.get("time") or ""
    sub = f"Was due {when}" if item.get("late") else f"Due now · {when}"
    lines = [f"⏰ <b>{esc(truncate(item.get('title') or 'Task', 200))}</b>", f"<i>{esc(sub)}</i>"]
    if footer:
        lines.append(f"<i>{esc(footer)}</i>")
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def _markup(*rows: list[InlineKeyboardButton | None]) -> InlineKeyboardMarkup | None:
    kept = [[b for b in row if b is not None] for row in rows]
    kept = [row for row in kept if row]
    return InlineKeyboardMarkup(inline_keyboard=kept) if kept else None


def task_reminder_keyboard(item: dict[str, Any]) -> InlineKeyboardMarkup | None:
    task_id = item["id"]
    return _markup(
        [_button("✓ Done", TaskReminderCb(action="done", id=task_id)), _button("⏭ Tomorrow", TaskReminderCb(action="tmr", id=task_id))],
        [_button(label, TaskReminderCb(action="snz", id=task_id, minutes=m)) for m, label in SNOOZE_CHOICES],
        [url_button("↗ Open task", item.get("url"))],
    )


def task_done_keyboard(task: dict[str, Any]) -> InlineKeyboardMarkup | None:
    return _markup([_button("↩ Undo", TaskReminderCb(action="undone", id=task["id"])), url_button("↗ Open task", task.get("url"))])


def task_moved_keyboard(task: dict[str, Any]) -> InlineKeyboardMarkup | None:
    previous = task.get("previousDueDate") or "-"
    return _markup([_button("↩ Undo", TaskReminderCb(action="due", id=task["id"], due=previous)), url_button("↗ Open task", task.get("url"))])


# --- snoozes ----------------------------------------------------------------------


class TaskReminderMemory:
    """The last cards sent (by task id, so Snooze can find the task) and the snoozed ones waiting."""

    def __init__(self, keep_sent: int = KEEP_SENT, keep_snoozed: int = KEEP_SNOOZED):
        self._sent: OrderedDict[str, dict[str, Any]] = OrderedDict()
        self._snoozed: list[tuple[datetime, dict[str, Any]]] = []
        self._keep_sent = keep_sent
        self._keep_snoozed = keep_snoozed

    def remember(self, item: dict[str, Any]) -> None:
        # Only what a card needs again; the delivery key stays out.
        self._sent[item["id"]] = {k: item.get(k) for k in ("id", "title", "when", "time", "url")}
        self._sent.move_to_end(item["id"])
        while len(self._sent) > self._keep_sent:
            self._sent.popitem(last=False)

    def get(self, task_id: str) -> dict[str, Any] | None:
        return self._sent.get(task_id)

    def snooze(self, item: dict[str, Any], until: datetime) -> None:
        self._snoozed = [(u, i) for u, i in self._snoozed if i["id"] != item["id"]]  # one snooze per task
        self._snoozed.append((until, item))
        self._snoozed.sort(key=lambda pair: pair[0])
        del self._snoozed[self._keep_snoozed :]

    def forget(self, task_id: str) -> None:
        """Done or moved: a pending snooze would remind of something settled."""
        self._snoozed = [(u, i) for u, i in self._snoozed if i["id"] != task_id]

    def due(self, now: datetime) -> list[dict[str, Any]]:
        ready = [i for until, i in self._snoozed if until <= now]
        self._snoozed = [(until, i) for until, i in self._snoozed if until > now]
        return ready

    def __len__(self) -> int:
        return len(self._snoozed)


# --- the loop ---------------------------------------------------------------------


async def send_task_reminder(bot: Any, chat_id: int, item: dict[str, Any], memory: TaskReminderMemory, *, footer: str | None = None) -> None:
    await send_card(bot, chat_id, task_reminder_text(item, footer=footer), task_reminder_keyboard(item))
    memory.remember(item)


async def task_reminders_once(
    bot: Any, api: Any, chat_id: int, memory: TaskReminderMemory, now: datetime | None = None, delivered: set[str] | None = None
) -> int:
    """Sends snoozed reminders whose time has come, then the due ones (each acked after sending).

    `delivered` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    now = now or datetime.now(UTC)
    delivered = delivered if delivered is not None else set()
    sent = 0
    for item in memory.due(now):
        try:
            await send_task_reminder(bot, chat_id, {**item, "late": True}, memory, footer="💤 Snoozed")
            sent += 1
        except Exception:
            log.warning("could not send a snoozed task reminder", exc_info=True, extra={"task_id": item.get("id")})
            memory.snooze(item, now + timedelta(minutes=1))
    try:
        items = await api.task_reminders_due()
    except Exception:
        log.warning("could not fetch due task reminders", exc_info=True)
        return sent
    for item in items:
        if item["key"] in delivered:
            continue
        try:
            await send_task_reminder(bot, chat_id, item, memory)
        except Exception:
            log.warning("could not send a task reminder", exc_info=True, extra={"task_id": item.get("id")})
            continue  # not acked: tried again next minute
        delivered.add(item["key"])
        sent += 1
        try:
            await api.ack_task_reminders([item["key"]])
        except Exception:
            log.warning("could not ack a task reminder", exc_info=True, extra={"task_id": item.get("id")})
    return sent


def task_reminders_task(bot: Any, api: Any, chat_id: int, memory: TaskReminderMemory) -> asyncio.Task:
    delivered: set[str] = set()
    return asyncio.create_task(
        every_minute(lambda: task_reminders_once(bot, api, chat_id, memory, delivered=delivered), name="task-reminders"),
        name="task-reminders",
    )
