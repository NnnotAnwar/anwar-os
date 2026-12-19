"""/goals, its +1 / Set… / Refresh buttons and the answer to the Set… prompt."""

from __future__ import annotations

import logging
from typing import Any

from aiogram import Bot, F, Router, types
from aiogram.exceptions import TelegramBadRequest
from aiogram.filters import Command
from aiogram.types import ForceReply

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..goals import (
    SET_PLACEHOLDER,
    GoalCb,
    GoalPrompts,
    goal_from_prompt,
    goals_keyboard,
    goals_text,
    is_set_prompt,
    logged_text,
    logged_toast,
    parse_value,
    set_prompt,
)
from ..keyboards import RetryCb, retry_keyboard
from ..tg import accessible, edit, typing

log = logging.getLogger(__name__)

NOT_A_NUMBER = "✋ <b>Send a number</b>, like <code>12</code> or <code>12.5</code>, as the answer to the prompt."
UNKNOWN_GOAL = "🤷 <b>I don't know which goal that was</b> (I was restarted).\nTap Set… on /goals again."


async def cmd_goals(message: types.Message, api: OsbotApi) -> None:
    await typing(message)
    try:
        data = await api.goals()
    except Exception as error:
        problem = describe(error, action="goals")
        retry = retry_keyboard(RetryCb(what="goals")) if problem.retry else None
        await message.answer(problem.html(), reply_markup=retry)
        return
    await message.answer(goals_text(data), reply_markup=goals_keyboard(data))


async def _redraw(callback: types.CallbackQuery, card: Any, api: OsbotApi, toast: str | None = None) -> None:
    try:
        data = await api.goals()
    except Exception as error:
        await callback.answer(describe(error, action="goals").toast(), show_alert=True)
        return
    await edit(card, goals_text(data), goals_keyboard(data))
    await callback.answer(toast)


async def _ask_for_value(target: Any, goal: dict[str, Any], prompts: GoalPrompts, card_id: int | None) -> None:
    """Sends the Set… prompt into the chat of `target` and remembers what it is for."""
    prompt = await target.answer(set_prompt(goal), reply_markup=ForceReply(force_reply=True, input_field_placeholder=SET_PLACEHOLDER))
    prompts.remember(prompt.chat.id, prompt.message_id, goal["id"], card_id)


async def on_goal(callback: types.CallbackQuery, callback_data: GoalCb, api: OsbotApi, goal_prompts: GoalPrompts) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD)
        return
    cb = callback_data
    if cb.action == "r":
        await _redraw(callback, card, api)
        return
    if cb.action == "p" and cb.id:
        try:
            data = await api.goal_log(cb.id, 1)
        except Exception as error:
            problem = describe(error, action="goal log")
            if problem.kind == "gone":
                await _redraw(callback, card, api, problem.toast())
            else:
                await callback.answer(problem.toast(), show_alert=True)
            return
        await edit(card, goals_text(data), goals_keyboard(data))
        await callback.answer(logged_toast(data.get("goal") or {}))
        return
    if cb.action == "s" and cb.id:
        try:
            data = await api.goals()
        except Exception as error:
            await callback.answer(describe(error, action="goals").toast(), show_alert=True)
            return
        goal = next((g for g in data.get("goals") or [] if g.get("id") == cb.id), None)
        if goal is None:
            await edit(card, goals_text(data), goals_keyboard(data))
            await callback.answer("That goal isn't active any more.")
            return
        await callback.answer()
        await _ask_for_value(card, goal, goal_prompts, card.message_id)
        return
    await callback.answer(texts.STALE)


async def on_goals_retry(callback: types.CallbackQuery, api: OsbotApi) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.STALE)
        return
    await _redraw(callback, card, api)


def set_answer(message: types.Message) -> bool:
    """Filter: a reply to our Set… prompt."""
    original = message.reply_to_message
    sender = getattr(original, "from_user", None)
    return original is not None and sender is not None and sender.is_bot and is_set_prompt(original.text)


async def answer_set(message: types.Message, bot: Bot, api: OsbotApi, goal_prompts: GoalPrompts) -> None:
    prompt = message.reply_to_message
    assert prompt is not None  # set_answer
    noted = goal_prompts.get(prompt.chat.id, prompt.message_id)
    goal_id = goal_from_prompt(prompt) or (noted[0] if noted else None)
    if goal_id is None:
        await message.answer(UNKNOWN_GOAL)
        return
    value = parse_value(message.text)
    if value is None:
        await message.reply(NOT_A_NUMBER)
        return
    await typing(message)
    try:
        data = await api.goal_set(goal_id, value)
    except Exception as error:
        await message.reply(describe(error, action="goal set").html())
        return
    # The card the prompt came from redraws in place when the bot still knows it; else a fresh one.
    card_id = noted[1] if noted else None
    if card_id is not None:
        try:
            await bot.edit_message_text(goals_text(data), chat_id=message.chat.id, message_id=card_id, reply_markup=goals_keyboard(data))
            redrawn = True
        except TelegramBadRequest as error:
            redrawn = "not modified" in str(error)
            if not redrawn:
                log.debug("could not redraw the goals card", exc_info=True)
        if redrawn:
            await message.reply(logged_text(data.get("goal") or {}))
            return
    await message.reply(goals_text(data), reply_markup=goals_keyboard(data))


def make_router() -> Router:
    router = Router(name="goals")
    router.message.register(cmd_goals, Command("goals"))
    router.message.register(answer_set, set_answer)
    router.callback_query.register(on_goal, GoalCb.filter())
    router.callback_query.register(on_goals_retry, RetryCb.filter(F.what == "goals"))
    return router
