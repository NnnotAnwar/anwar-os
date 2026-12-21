"""/reading (and /media), its Page… / +1 ep / ✓ Done / rating / Refresh buttons, and the answer to Page…."""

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
from ..keyboards import RetryCb, retry_keyboard
from ..media import (
    PAGE_PLACEHOLDER,
    MediaCb,
    MediaPrompts,
    done_toast,
    is_page_prompt,
    item_from_prompt,
    media_keyboard,
    media_text,
    page_prompt,
    parse_page,
    progress_text,
    progress_toast,
    rate_keyboard,
    rate_text,
)
from ..tg import accessible, edit, typing

log = logging.getLogger(__name__)

NOT_A_PAGE = "✋ <b>Send a page number</b>, like <code>150</code> or <code>150/600</code>, as the answer to the prompt."
UNKNOWN_ITEM = "🤷 <b>I don't know which book that was</b> (I was restarted).\nTap Page… on /reading again."
NOT_IN_PROGRESS = "That isn't in progress any more."


async def cmd_reading(message: types.Message, api: OsbotApi) -> None:
    await typing(message)
    try:
        data = await api.media()
    except Exception as error:
        problem = describe(error, action="media")
        retry = retry_keyboard(RetryCb(what="media")) if problem.retry else None
        await message.answer(problem.html(), reply_markup=retry)
        return
    await message.answer(media_text(data), reply_markup=media_keyboard(data))


async def _redraw(callback: types.CallbackQuery, card: Any, api: OsbotApi, toast: str | None = None) -> None:
    try:
        data = await api.media()
    except Exception as error:
        await callback.answer(describe(error, action="media").toast(), show_alert=True)
        return
    await edit(card, media_text(data), media_keyboard(data))
    await callback.answer(toast)


async def _changed(callback: types.CallbackQuery, card: Any, api: OsbotApi, call: Any, action: str, toast: Any) -> None:
    """Runs a change; on success redraws the card from its answer, on a gone item refreshes it."""
    try:
        data = await call
    except Exception as error:
        problem = describe(error, action=action)
        if problem.kind == "gone":
            await _redraw(callback, card, api, problem.toast())
        else:
            await callback.answer(problem.toast(), show_alert=True)
        return
    await edit(card, media_text(data), media_keyboard(data))
    await callback.answer(toast(data.get("item") or {}))


async def _in_progress(callback: types.CallbackQuery, card: Any, api: OsbotApi, item_id: str) -> dict[str, Any] | None:
    """The item as the card lists it now; None (card redrawn, toast said why) when it isn't in progress."""
    try:
        data = await api.media()
    except Exception as error:
        await callback.answer(describe(error, action="media").toast(), show_alert=True)
        return None
    item = next((i for i in data.get("items") or [] if i.get("id") == item_id), None)
    if item is None:
        await edit(card, media_text(data), media_keyboard(data))
        await callback.answer(NOT_IN_PROGRESS)
    return item


async def on_media(callback: types.CallbackQuery, callback_data: MediaCb, api: OsbotApi, media_prompts: MediaPrompts) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD)
        return
    cb = callback_data
    if cb.action in ("r", "b"):
        await _redraw(callback, card, api)
        return
    if cb.action == "e" and cb.id:
        await _changed(callback, card, api, api.media_progress(cb.id, next_episode=True), "media episode", progress_toast)
        return
    if cb.action == "d" and cb.id:
        item = await _in_progress(callback, card, api, cb.id)
        if item is None:
            return
        await edit(card, rate_text(item), rate_keyboard(cb.id))
        await callback.answer()
        return
    if cb.action == "s" and cb.id:
        rating = cb.n if 1 <= cb.n <= 5 else None
        await _changed(callback, card, api, api.media_done(cb.id, rating), "media done", done_toast)
        return
    if cb.action == "g" and cb.id:
        item = await _in_progress(callback, card, api, cb.id)
        if item is None:
            return
        await callback.answer()
        prompt = await card.answer(page_prompt(item), reply_markup=ForceReply(force_reply=True, input_field_placeholder=PAGE_PLACEHOLDER))
        media_prompts.remember(prompt.chat.id, prompt.message_id, cb.id, card.message_id)
        return
    await callback.answer(texts.STALE)


async def on_media_retry(callback: types.CallbackQuery, api: OsbotApi) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.STALE)
        return
    await _redraw(callback, card, api)


def page_answer(message: types.Message) -> bool:
    """Filter: a reply to our Page… prompt."""
    original = message.reply_to_message
    sender = getattr(original, "from_user", None)
    return original is not None and sender is not None and sender.is_bot and is_page_prompt(original.text)


async def answer_page(message: types.Message, bot: Bot, api: OsbotApi, media_prompts: MediaPrompts) -> None:
    prompt = message.reply_to_message
    assert prompt is not None  # page_answer
    noted = media_prompts.get(prompt.chat.id, prompt.message_id)
    item_id = item_from_prompt(prompt) or (noted[0] if noted else None)
    if item_id is None:
        await message.answer(UNKNOWN_ITEM)
        return
    page = parse_page(message.text)
    if page is None:
        await message.reply(NOT_A_PAGE)
        return
    await typing(message)
    try:
        data = await api.media_progress(item_id, page=page[0], total_pages=page[1])
    except Exception as error:
        await message.reply(describe(error, action="media page").html())
        return
    # The card the prompt came from redraws in place when the bot still knows it; else a fresh one.
    card_id = noted[1] if noted else None
    if card_id is not None:
        try:
            await bot.edit_message_text(media_text(data), chat_id=message.chat.id, message_id=card_id, reply_markup=media_keyboard(data))
            redrawn = True
        except TelegramBadRequest as error:
            redrawn = "not modified" in str(error)
            if not redrawn:
                log.debug("could not redraw the reading card", exc_info=True)
        if redrawn:
            await message.reply(progress_text(data.get("item") or {}))
            return
    await message.reply(media_text(data), reply_markup=media_keyboard(data))


def make_router() -> Router:
    router = Router(name="media")
    router.message.register(cmd_reading, Command("reading", "media"))
    router.message.register(answer_page, page_answer)
    router.callback_query.register(on_media, MediaCb.filter())
    router.callback_query.register(on_media_retry, RetryCb.filter(F.what == "media"))
    return router
