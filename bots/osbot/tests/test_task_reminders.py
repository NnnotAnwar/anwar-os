"""Task reminders: sent once when the web app says they're due, with Done / Tomorrow / Snooze and Undo."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

from osbot.api import ApiError
from osbot.task_reminders import (
    TaskReminderCb,
    TaskReminderMemory,
    task_reminder_keyboard,
    task_reminder_text,
    task_reminders_once,
)

from .conftest import TASK_ID, Tg, bot_message, buttons

NOW = datetime(2026, 12, 13, 19, 0, 2, tzinfo=UTC)
URL = f"https://os.example/app/tasks?task={TASK_ID}"
ITEM = {
    "key": f"{TASK_ID}:2026-12-13T20:00",
    "id": TASK_ID,
    "title": "Order the menus",
    "dueDate": "2026-12-13",
    "time": "20:00",
    "at": "2026-12-13T19:00:00.000Z",
    "late": False,
    "when": "20:00",
    "url": URL,
}
SNAPSHOT = {"id": TASK_ID, "title": "Order the menus", "done": True, "dueDate": "2026-12-13", "dueTime": "20:00", "overdue": False, "url": URL, "previousDueDate": "2026-12-13", "nextDue": None}


class FakeBot:
    def __init__(self, fail: bool = False):
        self.sent: list[SimpleNamespace] = []
        self.fail = fail

    async def send_message(self, chat_id, text, reply_markup=None):
        if self.fail:
            raise RuntimeError("telegram down")
        self.sent.append(SimpleNamespace(chat_id=chat_id, text=text, reply_markup=reply_markup))
        return SimpleNamespace(message_id=len(self.sent))


def api(items=(ITEM,), **over) -> SimpleNamespace:
    return SimpleNamespace(task_reminders_due=AsyncMock(return_value=list(items)), ack_task_reminders=AsyncMock(return_value=1), **over)


# --- the card ------------------------------------------------------------------------


def test_the_card_and_its_buttons():
    assert task_reminder_text(ITEM) == "⏰ <b>Order the menus</b>\n<i>Due now · 20:00</i>"
    assert task_reminder_text({**ITEM, "late": True, "when": "Sun 13 Dec · 20:00"}) == "⏰ <b>Order the menus</b>\n<i>Was due Sun 13 Dec · 20:00</i>"
    assert buttons(task_reminder_keyboard(ITEM)) == [
        ("✓ Done", f"tr:done:{TASK_ID}:0:"),
        ("⏭ Tomorrow", f"tr:tmr:{TASK_ID}:0:"),
        ("💤 10 min", f"tr:snz:{TASK_ID}:10:"),
        ("💤 1 h", f"tr:snz:{TASK_ID}:60:"),
        ("↗ Open task", URL),
    ]
    # The longest callback (Undo of Tomorrow) fits Telegram's 64 bytes.
    assert len(TaskReminderCb(action="due", id=TASK_ID, due="2026-12-13").pack().encode()) <= 64


# --- the loop ------------------------------------------------------------------------


async def test_sends_each_due_reminder_then_acks_it():
    bot, fake, memory = FakeBot(), api(), TaskReminderMemory()
    assert await task_reminders_once(bot, fake, 42, memory, NOW) == 1
    assert bot.sent[0].chat_id == 42 and bot.sent[0].text.startswith("⏰ <b>Order the menus</b>")
    fake.ack_task_reminders.assert_awaited_once_with([ITEM["key"]])
    assert memory.get(TASK_ID)["title"] == "Order the menus"


async def test_a_failed_send_is_not_acked_and_a_failed_fetch_sends_nothing():
    fake = api()
    assert await task_reminders_once(FakeBot(fail=True), fake, 42, TaskReminderMemory(), NOW) == 0
    fake.ack_task_reminders.assert_not_awaited()

    down = api()
    down.task_reminders_due = AsyncMock(side_effect=ApiError(503, "unavailable", "down"))
    bot = FakeBot()
    assert await task_reminders_once(bot, down, 42, TaskReminderMemory(), NOW) == 0
    assert bot.sent == []


async def test_a_snoozed_reminder_comes_back_once_marked_snoozed():
    bot, memory = FakeBot(), TaskReminderMemory()
    memory.remember(ITEM)
    memory.snooze(memory.get(TASK_ID), NOW + timedelta(minutes=10))
    memory.snooze(memory.get(TASK_ID), NOW + timedelta(minutes=60))  # a second snooze replaces the first
    assert len(memory) == 1
    assert await task_reminders_once(bot, api(items=()), 42, memory, NOW + timedelta(minutes=30)) == 0
    assert await task_reminders_once(bot, api(items=()), 42, memory, NOW + timedelta(minutes=61)) == 1
    assert bot.sent[0].text == "⏰ <b>Order the menus</b>\n<i>Was due 20:00</i>\n<i>💤 Snoozed</i>"
    assert len(memory) == 0


def test_done_forgets_a_pending_snooze():
    memory = TaskReminderMemory()
    memory.remember(ITEM)
    memory.snooze(memory.get(TASK_ID), NOW)
    memory.forget(TASK_ID)
    assert memory.due(NOW + timedelta(hours=1)) == []


# --- the buttons ---------------------------------------------------------------------


def card(tg: Tg) -> dict:
    return bot_message("⏰ <b>Order the menus</b>", reply_markup={"inline_keyboard": [[{"text": "↗ Open task", "url": URL}]]})


async def test_done_and_undo(tg: Tg):
    tg.api.task_action = AsyncMock(return_value=SNAPSHOT)
    await tg.press(f"tr:done:{TASK_ID}:0:", message=card(tg))
    tg.api.task_action.assert_awaited_once_with(TASK_ID, "complete", None)
    edited = tg.session.last("EditMessageText")
    assert edited.text == "✅ <s>Order the menus</s>\n<i>Done</i>"
    assert buttons(edited.reply_markup) == [("↩ Undo", f"tr:undone:{TASK_ID}:0:"), ("↗ Open task", URL)]
    assert tg.toast().text == "✅ Done"

    tg.api.task_action = AsyncMock(return_value={**SNAPSHOT, "done": False})
    await tg.press(f"tr:undone:{TASK_ID}:0:", message=card(tg))
    tg.api.task_action.assert_awaited_once_with(TASK_ID, "reopen", None)
    edited = tg.session.last("EditMessageText")
    assert edited.text.startswith("☐ <b>Order the menus</b>")
    assert buttons(edited.reply_markup)[0] == ("✓ Done", f"tr:done:{TASK_ID}:0:")


async def test_tomorrow_and_undo_restore_the_date(tg: Tg):
    tg.api.task_action = AsyncMock(return_value={**SNAPSHOT, "done": False, "dueDate": "2026-12-14"})
    await tg.press(f"tr:tmr:{TASK_ID}:0:", message=card(tg))
    tg.api.task_action.assert_awaited_once_with(TASK_ID, "postpone", None)
    assert buttons(tg.session.last("EditMessageText").reply_markup)[0] == ("↩ Undo", f"tr:due:{TASK_ID}:0:2026-12-13")

    await tg.press(f"tr:due:{TASK_ID}:0:2026-12-13", message=card(tg))
    tg.api.task_action.assert_awaited_with(TASK_ID, "schedule", "2026-12-13")


async def test_snooze_queues_it_and_keeps_only_the_link(tg: Tg):
    memory: TaskReminderMemory = tg.dp["task_reminders"]
    memory.remember(ITEM)
    await tg.press(f"tr:snz:{TASK_ID}:60:", message=card(tg))
    assert len(memory) == 1
    edited = tg.session.last("EditMessageText")
    assert "💤 Snoozed until" in edited.text
    assert buttons(edited.reply_markup) == [("↗ Open task", URL)]
    assert tg.toast().text.startswith("💤 I'll remind you again at")


async def test_snooze_after_a_restart_says_so(tg: Tg):
    await tg.press(f"tr:snz:{TASK_ID}:60:", message=card(tg))
    assert "I was restarted" in tg.toast().text
    assert len(tg.dp["task_reminders"]) == 0


async def test_a_task_gone_meanwhile_says_so(tg: Tg):
    tg.api.task_action = AsyncMock(side_effect=ApiError(404, "gone", "That task no longer exists."))
    await tg.press(f"tr:done:{TASK_ID}:0:", message=card(tg))
    assert "no longer exists" in tg.toast().text


def test_the_loop_and_the_buttons_share_one_memory():
    """The Snooze button and the sending loop must see the same queue, even while it's empty."""
    from osbot import app

    shared = TaskReminderMemory()
    dp = app.build_dispatcher(SimpleNamespace(), 42, task_reminders=shared)
    assert dp["task_reminders"] is shared


async def test_a_failing_ack_does_not_repeat_the_card_every_minute():
    fake = api()
    fake.ack_task_reminders = AsyncMock(side_effect=ApiError(500, "error"))
    bot, memory, delivered = FakeBot(), TaskReminderMemory(), set()
    assert await task_reminders_once(bot, fake, 42, memory, NOW, delivered) == 1
    assert await task_reminders_once(bot, fake, 42, memory, NOW, delivered) == 0
    assert len(bot.sent) == 1
