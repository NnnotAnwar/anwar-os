"""Voice messages: transcribed on the web app (ElevenLabs), then handled like text.

    voice message                     → "🎙 Heard" + the transcript, replying to it,
                                        and the text saved to the default place
                                        (the Inbox): the usual result card with
                                        ↗ Open · ↩ Undo, replying to the transcript
    captioned /ask, or the answer to
    the /ask prompt, or "/ask …"      → the transcript goes to the assistant
    🤖 Ask the assistant instead      → (on the transcript) the same text to the
                                        assistant; the Inbox item stays (↩ Undo)

The bot only downloads the recording from Telegram and posts it to the signed
internal API (POST voice); the ElevenLabs key lives on the web app, which keeps
nothing but the seconds used. Recordings over 5 minutes are refused before
they are downloaded. Because the transcript is a message of its own, the
capture buttons (Undo → other places, Try again) read it like any other text.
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
from ..keyboards import RetryCb, VoiceCb, heard_keyboard, retry_keyboard, saved_keyboard
from ..targets import CaptureTargets
from ..tg import accessible, edit_markup, typing
from . import assistant

log = logging.getLogger(__name__)

# Telegram lets bots download files up to 20 MB; 5 minutes of voice is ~1–2 MB.
MAX_BYTES = 4 * 1024 * 1024
ASK_PREFIX = re.compile(r"^\s*/ask(?:@\w+)?\b[\s,.:;!-]*", re.IGNORECASE)
# The whole transcript behind each recent "🎙 Heard" card, by (chat, message): the
# card shows only the start of a long one (texts.HEARD_MAX), and "Ask the
# assistant instead" should send all of it. Kept in memory, the last few only;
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


def _question(message: types.Message, transcript: str) -> str | None:
    """The question for the assistant when the voice message is meant for it, else None."""
    if ASK_PREFIX.match(message.caption or "") or assistant.ask_prompt_answer(message):
        return transcript
    if ASK_PREFIX.match(transcript):
        return ASK_PREFIX.sub("", transcript, count=1).strip() or None
    return None


async def on_voice(
    message: types.Message, bot: Bot, api: OsbotApi, targets: CaptureTargets, asking: asyncio.Lock, app_url: str | None = None
) -> None:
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

    question = _question(message, transcript)
    if question is not None:
        await message.reply(texts.heard_text(transcript))
        await assistant.ask(message, question, api, asking)
        return

    shown = await bot.send_message(
        message.chat.id, texts.heard_text(transcript), reply_parameters=ReplyParameters(message_id=message.message_id), reply_markup=heard_keyboard()
    )
    _remember(message.chat.id, shown.message_id, transcript)
    # Replies to the transcript, so Undo and Try again find the text (capture._original).
    under = ReplyParameters(message_id=shown.message_id)
    await targets.get()  # refreshes the default if it's stale
    kind = targets.default
    try:
        result = await api.capture(kind, transcript)
    except Exception as error:
        problem = describe(error, action="capture")
        retry = retry_keyboard(RetryCb(what="cap", kind=kind)) if problem.retry else None
        await bot.send_message(message.chat.id, problem.html(), reply_parameters=under, reply_markup=retry)
        return
    target = targets.find(str(result.get("kind") or ""))
    await bot.send_message(
        message.chat.id, texts.saved_text(result, target.label if target else None), reply_parameters=under, reply_markup=saved_keyboard(result, app_url=app_url)
    )


async def ask_instead(callback: types.CallbackQuery, api: OsbotApi, asking: asyncio.Lock) -> None:
    card = accessible(callback)
    transcript = texts.voice_transcript(card.text) if card is not None else None
    if card is not None and transcript is not None:
        transcript = full_transcript(card.chat.id, card.message_id, transcript)
    if card is None or transcript is None:
        await callback.answer(texts.GONE, show_alert=True)
        return
    if asking.locked():
        await callback.answer(texts.ASK_BUSY)
        return
    await callback.answer("Asking the assistant…")
    await edit_markup(card, None)
    await assistant.ask(card, transcript, api, asking)


def make_router() -> Router:
    router = Router(name="voice")
    router.message.register(on_voice, F.voice)
    router.callback_query.register(ask_instead, VoiceCb.filter(F.action == "ask"))
    return router
