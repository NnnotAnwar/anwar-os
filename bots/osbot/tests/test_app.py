"""Owner gate, dispatcher wiring and the shutdown path (no Telegram traffic)."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from aiogram.types import BotDescription, BotShortDescription, CallbackQuery, Message, Update

from osbot import app, texts
from osbot.config import Config
from osbot.digest import WeeklyMemory
from osbot.goals import GoalPrompts
from osbot.journal import JournalMemory
from osbot.media import MediaPrompts
from osbot.middleware import OwnerOnlyMiddleware
from osbot.snooze import ReminderMemory
from osbot.texts import NOT_OWNER

OWNER = 42


def message_update(chat_id: int) -> Update:
    return Update.model_validate(
        {
            "update_id": 1,
            "message": {
                "message_id": 1,
                "date": 0,
                "chat": {"id": chat_id, "type": "private"},
                "from": {"id": chat_id, "is_bot": False, "first_name": "X"},
                "text": "hi",
            },
        }
    )


async def test_owner_messages_pass_through():
    handler = AsyncMock(return_value="handled")
    update = message_update(OWNER)
    result = await OwnerOnlyMiddleware(OWNER)(handler, update, {"event_chat": update.message.chat})
    assert result == "handled"
    handler.assert_awaited_once()


async def test_everyone_else_gets_a_polite_refusal():
    handler = AsyncMock()
    update = message_update(7)
    with patch.object(Message, "answer", AsyncMock()) as answer:
        result = await OwnerOnlyMiddleware(OWNER)(handler, update, {"event_chat": update.message.chat})
    assert result is None
    handler.assert_not_awaited()
    answer.assert_awaited_once_with(NOT_OWNER)


async def test_groups_get_no_reply_at_all():
    handler = AsyncMock()
    update = Update.model_validate(
        {
            "update_id": 3,
            "message": {
                "message_id": 1,
                "date": 0,
                "chat": {"id": -100123, "type": "supergroup", "title": "G"},
                "from": {"id": OWNER, "is_bot": False, "first_name": "X"},
                "text": "/today",
            },
        }
    )
    with patch.object(Message, "answer", AsyncMock()) as answer:
        result = await OwnerOnlyMiddleware(OWNER)(handler, update, {"event_chat": update.message.chat})
    assert result is None
    handler.assert_not_awaited()
    answer.assert_not_awaited()


async def test_foreign_button_presses_are_refused_too():
    update = Update.model_validate(
        {
            "update_id": 2,
            "callback_query": {
                "id": "c1",
                "chat_instance": "x",
                "from": {"id": 7, "is_bot": False, "first_name": "X"},
                "data": "cap:note",
                "message": {"message_id": 1, "date": 0, "chat": {"id": 7, "type": "private"}, "text": "Save this?"},
            },
        }
    )
    handler = AsyncMock()
    with patch.object(CallbackQuery, "answer", AsyncMock()) as answer:
        await OwnerOnlyMiddleware(OWNER)(handler, update, {"event_chat": update.callback_query.message.chat})
    handler.assert_not_awaited()
    answer.assert_awaited_once_with(NOT_OWNER, show_alert=True)


async def test_updates_without_a_chat_are_dropped():
    handler = AsyncMock()
    await OwnerOnlyMiddleware(OWNER)(handler, SimpleNamespace(), {})
    handler.assert_not_awaited()


def test_build_dispatcher_wires_api_targets_and_routers():
    api = SimpleNamespace()
    dp = app.build_dispatcher(api, OWNER, app_url="https://os.example")
    assert dp["api"] is api
    assert dp["targets"].default == "inbox"
    assert dp["app_url"] == "https://os.example"
    assert isinstance(dp["reminders"], ReminderMemory)
    assert isinstance(dp["weekly"], WeeklyMemory)
    assert isinstance(dp["journal"], JournalMemory)
    assert isinstance(dp["asking"], asyncio.Lock)
    assert isinstance(dp["goal_prompts"], GoalPrompts)
    assert isinstance(dp["media_prompts"], MediaPrompts)
    # The journal, goals, find, voice and the assistant come before capture: a reply to their prompts is not something to save.
    assert [r.name for r in dp.sub_routers] == [
        "menu", "today", "weekly", "monthly", "habits", "goals", "media", "find", "inline", "brief", "journal", "closing", "documents", "people", "maintenance", "prices", "warranties", "parcels", "transport", "loans", "weather_alerts", "task_reminders", "alerts", "voice", "assistant", "capture", "fallback",
    ]
    # Routers are built per dispatcher, so a second one works too.
    assert len(app.build_dispatcher(api, OWNER).sub_routers) == 27


async def test_profile_is_only_written_when_it_differs():
    bot = AsyncMock()
    bot.get_my_commands.return_value = app.COMMANDS
    bot.get_my_short_description.return_value = BotShortDescription(short_description=texts.SHORT_DESCRIPTION)
    bot.get_my_description.return_value = BotDescription(description="old")
    await app.set_up_profile(bot)
    bot.set_my_commands.assert_not_awaited()
    bot.set_my_short_description.assert_not_awaited()
    bot.set_my_description.assert_awaited_once_with(description=texts.DESCRIPTION)

    # One failing call doesn't stop the others (or the bot).
    bot = AsyncMock()
    bot.get_my_commands.side_effect = RuntimeError("telegram down")
    bot.get_my_short_description.return_value = BotShortDescription(short_description="old")
    await app.set_up_profile(bot)
    bot.set_my_short_description.assert_awaited_once()
    assert all(len(c.description) <= 256 and c.command.islower() for c in app.COMMANDS)


async def test_a_mini_app_menu_button_goes_back_to_the_command_list():
    from aiogram.types import MenuButtonCommands, MenuButtonDefault, MenuButtonWebApp, WebAppInfo

    bot = AsyncMock()
    bot.get_my_commands.return_value = app.COMMANDS
    bot.get_my_short_description.return_value = BotShortDescription(short_description=texts.SHORT_DESCRIPTION)
    bot.get_my_description.return_value = BotDescription(description=texts.DESCRIPTION)
    bot.get_chat_menu_button.return_value = MenuButtonWebApp(text="Today", web_app=WebAppInfo(url="https://example.test/tg"))
    await app.set_up_profile(bot, 42, "https://example.test")
    bot.get_chat_menu_button.assert_awaited_once_with(chat_id=42)
    bot.set_chat_menu_button.assert_awaited_once_with(chat_id=42, menu_button=MenuButtonDefault())

    # Already the command list: nothing to write.
    bot.set_chat_menu_button.reset_mock()
    bot.get_chat_menu_button.return_value = MenuButtonCommands()
    await app.set_up_profile(bot, 42, "https://example.test")
    bot.set_chat_menu_button.assert_not_awaited()

    # Without the owner's chat (tests, old callers) the menu button is left alone.
    bot.reset_mock()
    await app.set_up_profile(bot)
    bot.get_chat_menu_button.assert_not_awaited()


class FakeDispatcher:
    def __init__(self):
        self._stop = asyncio.Event()
        self.stopped = False

    async def start_polling(self, bot, **kwargs):
        assert kwargs["handle_signals"] is False
        await self._stop.wait()

    async def stop_polling(self):
        self.stopped = True
        self._stop.set()

    def get(self, key, default=None):
        return default


async def test_stop_event_stops_polling_and_loops(monkeypatch):
    started = []

    def fake_tasks(bot, api, chat_id, version, started_at, reminders=None):
        async def forever():
            started.append((chat_id, version))
            await asyncio.Event().wait()

        return [asyncio.create_task(forever())]

    monkeypatch.setattr(app, "background_tasks", fake_tasks)
    bot = AsyncMock()
    dp = FakeDispatcher()
    stop = asyncio.Event()
    config = Config(bot_token="unused", api_url="http://web:3000", api_secret="x" * 32, owner_chat_id=OWNER, version="v1")

    task = asyncio.create_task(app._poll_until_stopped(bot, dp, SimpleNamespace(), config, datetime.now(UTC), stop))
    await asyncio.sleep(0.05)
    assert started == [(OWNER, "v1")]
    bot.delete_webhook.assert_awaited_once_with(drop_pending_updates=False)
    bot.set_my_commands.assert_awaited_once()

    stop.set()  # what the SIGTERM handler does
    await asyncio.wait_for(task, 2)
    assert dp.stopped


async def test_telegram_down_at_start_up_is_retried_and_the_heartbeat_runs_meanwhile(monkeypatch):
    started = []

    def fake_tasks(bot, api, chat_id, version, started_at, reminders=None):
        async def forever():
            started.append(version)
            await asyncio.Event().wait()

        return [asyncio.create_task(forever())]

    monkeypatch.setattr(app, "background_tasks", fake_tasks)
    monkeypatch.setattr(app, "STARTUP_RETRY_SECONDS", (0.01,))
    bot = AsyncMock()
    bot.delete_webhook.side_effect = [ConnectionResetError("reset by peer"), OSError("unreachable"), True]
    dp = FakeDispatcher()
    stop = asyncio.Event()
    config = Config(bot_token="unused", api_url="http://web:3000", api_secret="x" * 32, owner_chat_id=OWNER, version="v1")

    task = asyncio.create_task(app._poll_until_stopped(bot, dp, SimpleNamespace(), config, datetime.now(UTC), stop))
    await asyncio.sleep(0.1)
    assert started == ["v1"]  # the heartbeat loop did not wait for Telegram
    assert bot.delete_webhook.await_count == 3
    bot.set_my_commands.assert_awaited_once()
    assert not task.done()  # still polling, not crashed

    stop.set()
    await asyncio.wait_for(task, 2)
    assert dp.stopped


def test_mini_app_button_opens_today_and_only_over_https():
    from osbot import keyboards

    button = keyboards.mini_app_button("https://anwar-os.com/")
    assert button is not None and button.web_app.url == "https://anwar-os.com/tg?startapp=today"
    assert keyboards.mini_app_button("http://localhost:3000") is None
    assert keyboards.mini_app_button("http://web:3000") is None
    assert keyboards.mini_app_url("https://anwar-os.com/", "note") == "https://anwar-os.com/tg?startapp=note"
    inbox = keyboards.inbox_app_button("https://anwar-os.com")
    assert inbox is not None and inbox.text == "📱 Open Inbox" and inbox.web_app.url == "https://anwar-os.com/tg?startapp=inbox"
    assert keyboards.inbox_app_button("http://localhost:3000") is None
    help_rows = keyboards.help_keyboard("https://anwar-os.com").inline_keyboard
    assert help_rows[-1][0].web_app.url.endswith("/tg?startapp=today")
    assert keyboards.start_keyboard("http://localhost:3000") is None
    today = keyboards.today_keyboard({"tasks": [], "url": None}, 0, "https://anwar-os.com")
    assert today.inline_keyboard[-1][0].web_app is not None
