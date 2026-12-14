"""Buttons on a task reminder (task_reminders.py): Done, Tomorrow, Snooze and their Undo."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from aiogram import Router, types

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..fmt import clock
from ..keyboards import only_links
from ..task_reminders import (
    TaskReminderCb,
    TaskReminderMemory,
    task_done_keyboard,
    task_moved_keyboard,
    task_reminder_keyboard,
    task_reminder_text,
)
from ..tg import accessible, edit, edit_markup

ACTIONS = {"done": "complete", "undone": "reopen", "tmr": "postpone", "due": "schedule"}
TOASTS = {"done": "✅ Done", "undone": "↩ Back on the list", "tmr": "⏭ Moved to tomorrow", "due": "↩ Moved back"}


async def on_task_reminder(
    callback: types.CallbackQuery,
    callback_data: TaskReminderCb,
    api: OsbotApi,
    task_reminders: TaskReminderMemory,
    now: datetime | None = None,
) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD)
        return
    cb = callback_data

    if cb.action == "snz":
        item = task_reminders.get(cb.id)
        if item is None or cb.minutes <= 0:
            await edit_markup(card, only_links(card.reply_markup))
            await callback.answer(texts.CANT_SNOOZE_TASK, show_alert=True)
            return
        until = (now or datetime.now(UTC)) + timedelta(minutes=cb.minutes)
        task_reminders.snooze(item, until)
        await edit(card, task_reminder_text(item, footer=f"💤 Snoozed until {clock(until)}"), only_links(card.reply_markup))
        await callback.answer(f"💤 I'll remind you again at {clock(until)}")
        return

    action = ACTIONS.get(cb.action)
    if action is None:
        await callback.answer(texts.STALE)
        return
    due = None if cb.action != "due" or cb.due in ("", "-") else cb.due
    try:
        task = await api.task_action(cb.id, action, due)
    except Exception as error:
        problem = describe(error, action=f"task {action}")
        if problem.kind == "gone":
            await edit_markup(card, only_links(card.reply_markup))
        await callback.answer(problem.toast(), show_alert=True)
        return

    if cb.action == "done":
        task_reminders.forget(cb.id)
        await edit(card, texts.task_done_card(task), task_done_keyboard(task))
    elif cb.action == "tmr":
        task_reminders.forget(cb.id)
        await edit(card, texts.task_moved_card(task), task_moved_keyboard(task))
    else:
        # Undo: the task as it is now, with the reminder's buttons again.
        await edit(card, texts.task_card(task), task_reminder_keyboard(task))
    await callback.answer(TOASTS[cb.action])


def make_router() -> Router:
    router = Router(name="task_reminders")
    router.callback_query.register(on_task_reminder, TaskReminderCb.filter())
    return router
