"""Bot lifecycle: polling, background loops and graceful shutdown."""

from __future__ import annotations

import asyncio
import contextlib
import logging
import signal
from datetime import UTC, datetime

from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.client.session.base import BaseSession
from aiogram.enums import ParseMode
from aiogram.types import BotCommand, MenuButtonDefault, MenuButtonWebApp

from . import BOT_NAME, error_report, texts
from .api import OsbotApi
from .brief import BriefMemory, brief_task
from .budget_limits import limits_task
from .closing import ClosingMemory, closing_task
from .config import DEFAULT_APP_URL, Config
from .digest import WeeklyMemory, digest_tasks
from .documents import documents_task
from .files_check import files_check_task
from .fmt import set_timezone
from .goals import GoalPrompts
from .habits import habits_task
from .handlers import make_routers, on_error
from .journal import JournalMemory, journal_task
from .loans import loans_task
from .loops import background_tasks
from .maintenance import maintenance_task
from .media import MediaPrompts
from .middleware import OwnerOnlyMiddleware
from .monthly import MonthlyMemory, monthly_task
from .ops_alerts import ops_alerts_task
from .parcels import parcels_task
from .people import people_tasks
from .prices import prices_task
from .snooze import ReminderMemory
from .targets import CaptureTargets
from .task_reminders import TaskReminderMemory, task_reminders_task
from .tg import FitToTelegram
from .trips import trips_task
from .warranties import warranties_task
from .weather_alerts import weather_alerts_task

log = logging.getLogger(__name__)

# Time given to in-flight handlers after SIGTERM (Docker's default stop timeout is 10 s).
SHUTDOWN_TIMEOUT_SECONDS = 7

# The command menu (the "/" button next to the input field), most used first.
COMMANDS = [
    BotCommand(command="today", description="Today's calendar and due tasks"),
    BotCommand(command="ask", description="Ask the AI assistant (you confirm every change)"),
    BotCommand(command="find", description="Search notes, tasks, links, files…"),
    BotCommand(command="brief", description="The morning brief: your day in one card"),
    BotCommand(command="week", description="This week in review"),
    BotCommand(command="month", description="This month's report (or /month last)"),
    BotCommand(command="habits", description="Today's habits: tap to tick off"),
    BotCommand(command="goals", description="This year's goals: log progress"),
    BotCommand(command="reading", description="Books & films in progress: log a page, mark done"),
    BotCommand(command="journal", description="How was today? A face and one line"),
    BotCommand(command="people", description="Someone's birthday, contacts and gift ideas"),
    BotCommand(command="bus", description="Next trams and buses from your stops (or /bus Anděl)"),
    BotCommand(command="parcels", description="Parcels on the way and ready for pickup"),
    BotCommand(command="warranty", description="A purchase's warranty and its receipt"),
    BotCommand(command="closing", description="The closing checklist for the shift"),
    BotCommand(command="task", description="Add a task"),
    BotCommand(command="event", description="Add a calendar event"),
    BotCommand(command="note", description="Save a note"),
    BotCommand(command="link", description="Save a link"),
    BotCommand(command="idea", description="Save an idea"),
    BotCommand(command="parcel", description="Track a parcel: number and label"),
    BotCommand(command="save", description="Save to the Inbox"),
    BotCommand(command="lent", description="Note something you lent: /lent Petr drill"),
    BotCommand(command="borrowed", description="Note something you borrowed: /borrowed Anna 500 czk"),
    BotCommand(command="watch", description="Watch a product's price: /watch link [price]"),
    BotCommand(command="new", description="Start a new conversation with the assistant"),
    BotCommand(command="help", description="What I can do"),
]


def build_dispatcher(
    api: OsbotApi,
    owner_chat_id: int,
    *,
    app_url: str = DEFAULT_APP_URL,
    reminders: ReminderMemory | None = None,
    weekly: WeeklyMemory | None = None,
    journal: JournalMemory | None = None,
    task_reminders: TaskReminderMemory | None = None,
) -> Dispatcher:
    dp = Dispatcher()
    # Injected into handlers by argument name.
    dp["api"] = api
    dp["targets"] = CaptureTargets(api)
    dp["app_url"] = app_url
    dp["reminders"] = reminders if reminders is not None else ReminderMemory()
    # The weekly review's snooze, shared with its loop (digest.py).
    dp["weekly"] = weekly if weekly is not None else WeeklyMemory()
    # The journal's Undo snapshots (journal.py), shared with its evening loop.
    dp["journal"] = journal if journal is not None else JournalMemory()
    # Task reminders' snoozes (task_reminders.py), shared with their loop.
    dp["task_reminders"] = task_reminders if task_reminders is not None else TaskReminderMemory()
    # Which goal each recent Set… prompt is for (goals.py; the prompt's link survives a restart, this doesn't).
    dp["goal_prompts"] = GoalPrompts()
    # Which book each recent Page… prompt is for (media.py; same arrangement as the goals' Set…).
    dp["media_prompts"] = MediaPrompts()
    # One assistant turn at a time (handlers/assistant.py).
    dp["asking"] = asyncio.Lock()
    dp.update.outer_middleware(OwnerOnlyMiddleware(owner_chat_id))
    for router in make_routers():
        dp.include_router(router)
    dp.errors.register(on_error)
    return dp


async def set_up_profile(bot: Bot, owner_chat_id: int | None = None, app_url: str | None = None) -> None:
    """Command menu and descriptions, set only when they differ (these calls are rate-limited).
    With the owner's chat: a Mini App menu button there (set by 9b890ee) goes back to the
    default, the command list; the Mini App opens from buttons in /start, /help and /today."""
    steps = [
        (
            "commands",
            lambda: bot.get_my_commands(),
            lambda current: [(c.command, c.description) for c in current] == [(c.command, c.description) for c in COMMANDS],
            lambda: bot.set_my_commands(COMMANDS),
        ),
        (
            "short description",
            lambda: bot.get_my_short_description(),
            lambda current: current.short_description == texts.SHORT_DESCRIPTION,
            lambda: bot.set_my_short_description(short_description=texts.SHORT_DESCRIPTION),
        ),
        (
            "description",
            lambda: bot.get_my_description(),
            lambda current: current.description == texts.DESCRIPTION,
            lambda: bot.set_my_description(description=texts.DESCRIPTION),
        ),
    ]
    if owner_chat_id is not None:
        steps.append(
            (
                "menu button",
                lambda: bot.get_chat_menu_button(chat_id=owner_chat_id),
                lambda current: not isinstance(current, MenuButtonWebApp),
                lambda: bot.set_chat_menu_button(chat_id=owner_chat_id, menu_button=MenuButtonDefault()),
            )
        )
    for name, get, same, put in steps:
        try:
            if not same(await get()):
                await put()
                log.info(f"updated the bot's {name}")
        except Exception:
            log.warning(f"could not set the bot's {name}", exc_info=True)


INLINE_OFF_HINT = "inline mode is off: in @BotFather send /setinline, pick this bot and set the placeholder “Search anwar.os…”"


async def check_inline_mode(bot: Bot) -> bool | None:
    """Logs a one-line hint when inline mode (inline.py) is switched off in @BotFather.
    Returns whether it's on, or None when Telegram didn't say."""
    try:
        me = await bot.get_me()
    except Exception:
        log.warning("could not check inline mode", exc_info=True)
        return None
    supported = getattr(me, "supports_inline_queries", None)
    if supported is False:
        log.info(INLINE_OFF_HINT)
    return supported if isinstance(supported, bool) else None


def _install_signal_handlers(stop: asyncio.Event) -> None:
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        with contextlib.suppress(NotImplementedError):  # not available on Windows
            loop.add_signal_handler(sig, stop.set)


def make_bot(token: str, session: BaseSession | None = None) -> Bot:
    """The Bot: every text is HTML (texts.py), links in messages don't unfurl, and
    every message is cut to Telegram's 4096 characters on its way out (tg.fit)."""
    bot = Bot(token=token, session=session, default=DefaultBotProperties(parse_mode=ParseMode.HTML, link_preview_is_disabled=True))
    bot.session.middleware(FitToTelegram())
    return bot


async def run_bot(config: Config) -> None:
    # Installed first, so SIGTERM during startup is not ignored (we run as PID 1).
    stop = asyncio.Event()
    _install_signal_handlers(stop)
    started_at = datetime.now(UTC)
    log.info("starting", extra={"bot": BOT_NAME, "version": config.version, "api": config.api_url})

    set_timezone(config.timezone)
    reminders = ReminderMemory()
    async with OsbotApi(config.api_url, config.api_secret) as api:
        bot = make_bot(config.bot_token)
        dp = build_dispatcher(api, config.owner_chat_id, app_url=config.app_url, reminders=reminders)
        # Unhandled exceptions from here on also go to the app's error log.
        reporter = error_report.install(api)
        try:
            await _poll_until_stopped(bot, dp, api, config, started_at, stop, reminders)
        finally:
            error_report.uninstall(reporter)
            await reporter.drain()
            await bot.session.close()
    log.info("stopped")


# Waits between start-up attempts while Telegram can't be reached: 2, 4, 8 … 60 s.
STARTUP_RETRY_SECONDS = (2, 4, 8, 15, 30, 60)


async def _telegram(bot: Bot, dp: Dispatcher, owner_chat_id: int | None = None, app_url: str | None = None) -> None:
    """Clears any webhook (retrying until Telegram answers), sets the profile, then polls."""
    attempt = 0
    while True:
        try:
            await bot.delete_webhook(drop_pending_updates=False)
            break
        except Exception as error:
            wait = STARTUP_RETRY_SECONDS[min(attempt, len(STARTUP_RETRY_SECONDS) - 1)]
            attempt += 1
            log.warning(f"Telegram unreachable at start-up ({type(error).__name__}); retrying in {wait} s")
            await asyncio.sleep(wait)
    await set_up_profile(bot, owner_chat_id, app_url)
    await check_inline_mode(bot)
    # Polls for the update types the routers handle (inline_query included:
    # aiogram's resolve_used_update_types). aiogram retries polling errors itself, with its own backoff.
    await dp.start_polling(bot, handle_signals=False, tasks_shutdown_timeout=SHUTDOWN_TIMEOUT_SECONDS)


async def _poll_until_stopped(
    bot: Bot,
    dp: Dispatcher,
    api: OsbotApi,
    config: Config,
    started_at: datetime,
    stop: asyncio.Event,
    reminders: ReminderMemory | None = None,
) -> None:
    # Telegram comes first in its own task, so a Telegram outage at start-up
    # neither kills the bot nor holds back the heartbeat to web (which is what
    # the deploy waits for): it would roll a good image back over a network blip.
    polling = asyncio.create_task(_telegram(bot, dp, config.owner_chat_id, config.app_url), name="polling")
    loops = background_tasks(bot, api, config.owner_chat_id, config.version, started_at, reminders)
    loops += digest_tasks(bot, api, config.owner_chat_id, dp.get("weekly") or WeeklyMemory())
    loops.append(ops_alerts_task(bot, api, config.owner_chat_id, config.app_url))
    loops.append(files_check_task(api))
    loops.append(limits_task(bot, api, config.owner_chat_id))
    loops.append(monthly_task(bot, api, config.owner_chat_id, MonthlyMemory()))
    loops.append(habits_task(bot, api, config.owner_chat_id))
    loops.append(brief_task(bot, api, config.owner_chat_id, BriefMemory(), config.app_url))
    loops.append(journal_task(bot, api, config.owner_chat_id, dp.get("journal") or JournalMemory()))
    loops.append(documents_task(bot, api, config.owner_chat_id))
    loops += people_tasks(bot, api, config.owner_chat_id, config.app_url)
    loops.append(maintenance_task(bot, api, config.owner_chat_id, config.app_url))
    loops.append(loans_task(bot, api, config.owner_chat_id))
    loops.append(trips_task(bot, api, config.owner_chat_id, config.app_url))
    loops.append(parcels_task(bot, api, config.owner_chat_id))
    loops.append(warranties_task(bot, api, config.owner_chat_id))
    loops.append(prices_task(bot, api, config.owner_chat_id))
    loops.append(weather_alerts_task(bot, api, config.owner_chat_id))
    loops.append(closing_task(bot, api, config.owner_chat_id, ClosingMemory()))
    # Shared with the Snooze button. Not `or`: an empty memory is falsy (it has __len__).
    task_memory = dp.get("task_reminders")
    loops.append(task_reminders_task(bot, api, config.owner_chat_id, task_memory if task_memory is not None else TaskReminderMemory()))
    stopper = asyncio.create_task(stop.wait(), name="stop-signal")
    tasks = [polling, *loops, stopper]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        if stop.is_set():
            log.info("shutdown requested")
        if not polling.done():
            try:
                await asyncio.wait_for(dp.stop_polling(), SHUTDOWN_TIMEOUT_SECONDS + 1)
            except (RuntimeError, TimeoutError):  # not started yet / handlers too slow
                pass
    finally:
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
    failure = None if polling.cancelled() else polling.exception()
    if failure is not None:
        raise failure
