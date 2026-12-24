"""Voice messages: transcribed on the web app (ElevenLabs), then sent to the assistant.

    voice message       → "🎙 Heard" + the transcript, replying to it, and the
                          assistant's answer; nothing is saved by itself (what
                          the assistant wants to add waits for ✅ Confirm)
    📥 Save instead     → (on the transcript) "Save this to…" with every
                          destination, replying to the transcript
    the assistant can't
    answer (off, busy,
    down)               → the transcript also gets 🤖 Ask again

The bot only downloads the recording from Telegram and posts it to the signed
internal API (POST voice); the ElevenLabs key lives on the web app, which keeps
nothing but the seconds used. Recordings over 5 minutes are refused before
they are downloaded. Because the transcript is a message of its own, the
capture buttons (Save this to…, Undo, Try again) read it like any other text.
"""

from __future__ import annotations

import asyncio
import io
import logging
import re
from collections import OrderedDict

from aiogram import Bot, F, Router, types
from aiogram.types import ReplyParameters

from .. import texts
from ..api import ApiError, OsbotApi
from ..errors import describe
from ..keyboards import VoiceCb, capture_keyboard, heard_keyboard
from ..targets import CaptureTargets
from ..tg import accessible, edit_markup, typing
from . import assistant

log = logging.getLogger(__name__)

# Telegram lets bots download files up to 20 MB; 5 minutes of voice is ~1–2 MB.
MAX_BYTES = 4 * 1024 * 1024
ASK_PREFIX = re.compile(r"^\s*/ask(?:@\w+)?\b[\s,.:;!-]*", re.IGNORECASE)
# The whole transcript behind each recent "🎙 Heard" card, by (chat, message): the
# card shows only the start of a long one (texts.HEARD_MAX), and "Save instead"
# and "Ask again" should use all of it. Kept in memory, the last few only;
# after a restart the button falls back to the text on the card.
FULL_TEXT: OrderedDict[tuple[int, int], str] = OrderedDict()
FULL_TEXT_KEEP = 50


def _remember(chat_id: int, message_id: int, transcript: str) -> None:
    FULL_TEXT[(chat_id, message_id)] = transcript
    while len(FULL_TEXT) > FULL_TEXT_KEEP:
        FULL_TEXT.popitem(last=False)


def full_transcript(chat_id: int, message_id: int, shown: str) -> str:
    """The whole transcript behind a "🎙 Heard" card while it is remembered, else what the card shows."""
    full = FULL_TEXT.get((chat_id, message_id))
    return full if full is not None and full.startswith(shown.removesuffix("…").rstrip()) else shown


async def download(bot: Bot, file_id: str) -> bytes:
    """The recording's bytes (a seam for the tests)."""
    buffer = io.BytesIO()
    await bot.download(file_id, destination=buffer)
    return buffer.getvalue()


def _refusal(error: BaseException) -> str:
    if isinstance(error, ApiError):
        refusal = texts.voice_refusal(error.code, error.message)
        if refusal:
            return refusal
    return describe(error, action="voice").html()


async def on_voice(message: types.Message, bot: Bot, api: OsbotApi, asking: asyncio.Lock) -> None:
    voice = message.voice
    if voice is None:
        return
    if (voice.duration or 0) > texts.VOICE_MAX_SECONDS or (voice.file_size or 0) > MAX_BYTES:
        await message.reply(texts.VOICE_TOO_LONG)
        return
    await typing(message)
    try:
        audio = await download(bot, voice.file_id)
        heard = await api.transcribe(audio, voice.duration or 0, voice.mime_type or "audio/ogg")
    except Exception as error:
        await message.reply(_refusal(error))
        return
    transcript = str(heard.get("text") or "").strip()
    if not transcript:
        await message.reply(texts.VOICE_EMPTY)
        return

    shown = await bot.send_message(
        message.chat.id, texts.heard_text(transcript), reply_parameters=ReplyParameters(message_id=message.message_id), reply_markup=heard_keyboard()
    )
    _remember(message.chat.id, shown.message_id, transcript)
    # "/ask …" said aloud: the question without the command.
    question = ASK_PREFIX.sub("", transcript, count=1).strip() or transcript
    if not await assistant.ask(message, question, api, asking):
        await edit_markup(shown.as_(bot), heard_keyboard(ask=True))


def _heard(callback: types.CallbackQuery) -> tuple[types.Message, str] | None:
    """The "🎙 Heard" card a button is on, with its whole transcript."""
    card = accessible(callback)
    transcript = texts.voice_transcript(card.text) if card is not None else None
    if card is None or transcript is None:
        return None
    return card, full_transcript(card.chat.id, card.message_id, transcript)


async def save_instead(callback: types.CallbackQuery, targets: CaptureTargets) -> None:
    heard = _heard(callback)
    if heard is None:
        await callback.answer(texts.GONE, show_alert=True)
        return
    card, transcript = heard
    # Replies to the transcript, so the destination buttons find the text (capture._original).
    await card.reply(texts.ASK_TARGET, reply_markup=capture_keyboard(await targets.get(), has_url=False, text=transcript))
    await callback.answer()


async def ask_again(callback: types.CallbackQuery, api: OsbotApi, asking: asyncio.Lock) -> None:
    heard = _heard(callback)
    if heard is None:
        await callback.answer(texts.GONE, show_alert=True)
        return
    if asking.locked():
        await callback.answer(texts.ASK_BUSY)
        return
    card, transcript = heard
    await callback.answer("Asking the assistant…")
    await edit_markup(card, heard_keyboard())
    if not await assistant.ask(card, transcript, api, asking):
        await edit_markup(card, heard_keyboard(ask=True))


def make_router() -> Router:
    router = Router(name="voice")
    router.message.register(on_voice, F.voice)
    router.callback_query.register(ask_again, VoiceCb.filter(F.action == "ask"))
    router.callback_query.register(save_instead, VoiceCb.filter(F.action == "save"))
    return router
