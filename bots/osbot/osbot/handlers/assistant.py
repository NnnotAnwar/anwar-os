"""The AI assistant from Telegram: /ask, /new and the Confirm / Cancel buttons.

    /ask <question>   one turn of the owner's ongoing conversation (the same
                      engine, tools and chat list as the web app's Assistant)
    /ask              a ForceReply prompt; the answer to it is the question
    /new              the next /ask starts a new conversation

Plain messages are not sent to the assistant: they stay quick capture
(handlers/capture.py). A change the assistant wants to make comes back as one
card with ✅ Confirm / ✖️ Cancel; a tap answers every card of that step and the
turn goes on, its reply arriving like any other.

One question at a time: while a turn runs, more questions and taps get "still
working" (an asyncio.Lock in the dispatcher, `asking`). Nothing else is kept:
the conversation lives in the web app, and a card's id is in its buttons.
Photos (receipts) are not sent to the assistant yet.
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram import Router, types
from aiogram.filters import Command, CommandObject

from .. import markdown, texts
from ..api import ApiError, OsbotApi
from ..errors import describe
from ..keyboards import AskCb, ask_prompt_reply, confirm_keyboard
from ..tg import accessible, answer_html, edit, keep_typing

log = logging.getLogger(__name__)


def _refusal(error: BaseException) -> str | None:
    return texts.ask_refusal(error.code, error.message) if isinstance(error, ApiError) else None


async def _show(message: types.Message, reply: dict[str, Any]) -> None:
    """The turn's words (as many messages as needed), notices, then the cards waiting for a tap."""
    chunks = markdown.render(str(reply.get("text") or ""))
    notices = texts.notice_lines(reply.get("notices") or [])
    cards = reply.get("cards") or []
    if notices:
        if chunks and len(chunks[-1]) + len(notices) < markdown.CHUNK:
            chunks[-1] = f"{chunks[-1]}\n\n{notices}"
        else:
            chunks.append(notices)
    if not chunks and not cards and not reply.get("results"):
        chunks = [texts.ASK_EMPTY]
    for chunk in chunks:
        await answer_html(message, chunk)
    if cards:
        await answer_html(message, texts.card_text(cards), confirm_keyboard(cards, reply.get("url")))


async def ask(message: types.Message, question: str, api: OsbotApi, asking: asyncio.Lock) -> None:
    if asking.locked():
        await message.answer(texts.ASK_BUSY)
        return
    async with asking:
        try:
            async with keep_typing(message):
                reply = await api.assistant(question)
        except Exception as error:
            await message.answer(_refusal(error) or describe(error, action="assistant").html())
            return
        await _show(message, reply)


async def cmd_ask(message: types.Message, command: CommandObject, api: OsbotApi, asking: asyncio.Lock) -> None:
    question = (command.args or "").strip()
    if not question:
        await message.answer(texts.ASK_PROMPT, reply_markup=ask_prompt_reply())
        return
    await ask(message, question, api, asking)


def ask_prompt_answer(message: types.Message) -> bool:
    """Filter: a reply to our "Ask the assistant" prompt."""
    original = message.reply_to_message
    sender = getattr(original, "from_user", None)
    return original is not None and sender is not None and sender.is_bot and texts.is_ask_prompt(original.text)


async def answer_ask_prompt(message: types.Message, api: OsbotApi, asking: asyncio.Lock) -> None:
    question = (message.text or message.caption or "").strip()
    if not question:
        await message.answer(texts.ASK_PROMPT, reply_markup=ask_prompt_reply())
        return
    await ask(message, question, api, asking)


async def cmd_new(message: types.Message, api: OsbotApi, asking: asyncio.Lock) -> None:
    if asking.locked():
        await message.answer(texts.ASK_BUSY)
        return
    try:
        ended = await api.assistant_new()
    except Exception as error:
        await message.answer(describe(error, action="assistant new").html())
        return
    await message.answer(texts.ASK_NEW if ended else texts.ASK_NEW_NONE)


async def on_decide(callback: types.CallbackQuery, callback_data: AskCb, api: OsbotApi, asking: asyncio.Lock) -> None:
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD, show_alert=True)
        return
    if asking.locked():
        await callback.answer(texts.ASK_BUSY)
        return
    async with asking:
        original = card.html_text
        markup = card.reply_markup
        approve = callback_data.action == "y"
        # Answer the tap at once (Telegram gives up on it after a few seconds); the turn can take longer.
        await callback.answer("Confirming…" if approve else "Cancelling…")
        await edit(card, f"{original}\n\n<i>{texts.ASK_WORKING}</i>", None)
        try:
            async with keep_typing(card):
                reply = await api.assistant_decide("approve" if approve else "reject", callback_data.card)
        except ApiError as error:
            if error.code == "stale":
                await edit(card, f"{original}\n\n<i>{texts.ASK_STALE}</i>", None)
                return
            await edit(card, original, markup)  # the buttons again: the tap did nothing
            await card.answer(_refusal(error) or describe(error, action="assistant decide").html())
            return
        except Exception as error:
            await edit(card, original, markup)
            await card.answer(describe(error, action="assistant decide").html())
            return
        outcome = texts.result_lines(reply.get("results") or []) or ("✅ <b>Confirmed</b>" if approve else "✖️ <b>Cancelled</b>")
        await edit(card, f"{original}\n\n{outcome}", None)
        await _show(card, reply)


def make_router() -> Router:
    router = Router(name="assistant")
    router.message.register(cmd_ask, Command("ask"))
    router.message.register(cmd_new, Command("new"))
    router.message.register(answer_ask_prompt, ask_prompt_answer)
    router.callback_query.register(on_decide, AskCb.filter())
    return router
