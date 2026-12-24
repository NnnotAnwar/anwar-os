"""The AI assistant from Telegram: /ask, /new and the Confirm / Cancel buttons.

    /ask <question>   one turn of the owner's ongoing conversation (the same
                      engine, tools and chat list as the web app's Assistant)
    /ask              a ForceReply prompt; the answer to it is the question
    photo + /ask      a photo (or an image sent as a file) captioned /ask, or
                      sent as the answer to the prompt: the picture goes with
                      the question (the caption, maybe empty). The web app
                      shows it to Claude for that turn only and never stores it
    /new              the next /ask starts a new conversation

Plain messages are not sent to the assistant: they stay quick capture
(handlers/capture.py). A change the assistant wants to make comes back as one
card with ✅ Confirm / ✖️ Cancel; a tap answers every card of that step and the
turn goes on, its reply arriving like any other.

One question at a time: while a turn runs, more questions and taps get "still
working" (an asyncio.Lock in the dispatcher, `asking`). Nothing else is kept:
the conversation lives in the web app, and a card's id is in its buttons.
A photo is downloaded from Telegram into memory, posted with the question and
dropped; it is never written to disk.
"""

from __future__ import annotations

import asyncio
import io
import logging
import re
from typing import Any

from aiogram import Bot, Router, types
from aiogram.filters import Command, CommandObject

from .. import markdown, texts
from ..api import ApiError, OsbotApi
from ..errors import describe
from ..keyboards import AskCb, ask_prompt_reply, confirm_keyboard
from ..tg import accessible, answer_html, edit, fit, keep_typing, typing

log = logging.getLogger(__name__)

ASK_PREFIX = re.compile(r"^\s*/ask(?:@\w+)?\b[\s,.:;!-]*", re.IGNORECASE)
# The web app takes a photo up to MAX_IMAGE_BASE64 (4 000 000) base64 characters, ≈ 3 MB.
MAX_PHOTO_BYTES = 3_000_000
# Claude scales anything larger down to about this anyway; Telegram keeps several sizes of a photo.
PHOTO_SIDE = 1600
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}


async def download(bot: Bot, file_id: str) -> bytes:
    """A picture's bytes, in memory (a seam for the tests)."""
    buffer = io.BytesIO()
    await bot.download(file_id, destination=buffer)
    return buffer.getvalue()


def has_picture(message: types.Message) -> bool:
    return bool(message.photo) or (message.document is not None and (message.document.mime_type or "").startswith("image/"))


def picture(message: types.Message) -> str | tuple[str]:
    """(file_id,) of the picture to send, or the HTML saying why it can't go."""
    if message.photo:
        # The largest size up to PHOTO_SIDE, else the largest small enough to send.
        light = sorted((p for p in message.photo if (p.file_size or 0) <= MAX_PHOTO_BYTES), key=lambda p: p.width * p.height)
        fitting = [p for p in light if max(p.width, p.height) <= PHOTO_SIDE]
        chosen = fitting or light
        return (chosen[-1].file_id,) if chosen else texts.PHOTO_TOO_LARGE
    document = message.document
    assert document is not None  # has_picture
    if (document.mime_type or "") not in IMAGE_TYPES:
        return texts.PHOTO_WRONG_TYPE
    if (document.file_size or 0) > MAX_PHOTO_BYTES:
        return texts.PHOTO_TOO_LARGE
    return (document.file_id,)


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
        text, all_shown = texts.card_view(cards)
        await answer_html(message, text, confirm_keyboard(cards, reply.get("url"), all_shown=all_shown))


async def ask(message: types.Message, question: str, api: OsbotApi, asking: asyncio.Lock, image: bytes | None = None) -> bool:
    """Asks and shows the answer; False when there was none (busy, off, failed), which it says."""
    if asking.locked():
        await message.answer(texts.ASK_BUSY)
        return False
    async with asking:
        try:
            async with keep_typing(message):
                reply = await (api.assistant(question) if image is None else api.assistant(question, image=image))
        except Exception as error:
            await message.answer(_refusal(error) or describe(error, action="assistant").html())
            return False
        await _show(message, reply)
    return True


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


def photo_for_ask(message: types.Message) -> bool:
    """Filter: a photo (or image file) captioned /ask, or sent as the answer to the /ask prompt."""
    return has_picture(message) and (bool(ASK_PREFIX.match(message.caption or "")) or ask_prompt_answer(message))


async def ask_with_photo(message: types.Message, bot: Bot, api: OsbotApi, asking: asyncio.Lock) -> None:
    chosen = picture(message)
    if isinstance(chosen, str):
        await message.reply(chosen)
        return
    if asking.locked():
        await message.answer(texts.ASK_BUSY)
        return
    caption = message.caption or ""
    question = ASK_PREFIX.sub("", caption, count=1).strip() if ASK_PREFIX.match(caption) else caption.strip()
    await typing(message)
    try:
        image = await download(bot, chosen[0])
    except Exception:
        log.warning("could not download the photo", exc_info=True)
        await message.reply(texts.PHOTO_NOT_DOWNLOADED)
        return
    await ask(message, question, api, asking, image=image)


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
        # The card can be near Telegram's 4096 already: its end gives way to the status line.
        await edit(card, fit(original, tail=f"\n\n<i>{texts.ASK_WORKING}</i>"), None)
        try:
            async with keep_typing(card):
                reply = await api.assistant_decide("approve" if approve else "reject", callback_data.card)
        except ApiError as error:
            if error.code == "stale":
                await edit(card, fit(original, tail=f"\n\n<i>{texts.ASK_STALE}</i>"), None)
                return
            await edit(card, original, markup)  # the buttons again: the tap did nothing
            await card.answer(_refusal(error) or describe(error, action="assistant decide").html())
            return
        except Exception as error:
            await edit(card, original, markup)
            await card.answer(describe(error, action="assistant decide").html())
            return
        outcome = texts.result_lines(reply.get("results") or []) or ("✅ <b>Confirmed</b>" if approve else "✖️ <b>Cancelled</b>")
        await edit(card, fit(original, tail=f"\n\n{outcome}"), None)
        await _show(card, reply)


def make_router() -> Router:
    router = Router(name="assistant")
    # Before /ask: Command("ask") also matches a caption, and would leave the photo behind.
    router.message.register(ask_with_photo, photo_for_ask)
    router.message.register(cmd_ask, Command("ask"))
    router.message.register(cmd_new, Command("new"))
    router.message.register(answer_ask_prompt, ask_prompt_answer)
    router.callback_query.register(on_decide, AskCb.filter())
    return router
