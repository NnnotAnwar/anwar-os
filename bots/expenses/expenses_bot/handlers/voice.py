"""A voice message (or an audio file) -> "🎙 Heard: …" -> the same entry as if typed.

    🎙 voice ─▶ typing… ─▶ POST voice (anwar.os: ElevenLabs) ─▶ "🎙 Heard: двести пятьдесят кофе"
                                                                │
              the bot's parser reads it ("250 кофе.")  ◀────────┤
              else POST voice/entry (Claude) → "250 кофе"  ◀────┘   (or "not an entry" + the usual hint)
                                                                │
              handle_entry: the picker, income, other currencies, exactly as typed

After /income the next voice message is income, like the next typed one. Recordings
over 5 minutes (or over 4 MB) are refused before they are downloaded. The bot holds
no ElevenLabs or Anthropic key; the recording lives in memory for one call, and
neither it nor the transcript is stored or logged.
"""

from __future__ import annotations

import contextlib
import io
import logging
from html import escape as _escape

from aiogram import Bot, F, Router, types
from aiogram.enums import ChatAction
from aiogram.fsm.context import FSMContext

from ..api import ApiError, BudgetApi
from ..errors import describe
from ..money import parse_entry
from ..spoken import read_spoken
from ..voice_api import spoken_entry, transcribe
from .common import Flow
from .expense import handle_entry

log = logging.getLogger(__name__)
router = Router(name="voice")

MAX_SECONDS = 5 * 60
# What the web app accepts (src/core/voice.ts); 5 minutes of Telegram voice is ~1–2 MB.
MAX_BYTES = 4 * 1024 * 1024
# The "Heard" line shows the start of a long transcript only.
HEARD_MAX = 400

TOO_LONG = "🎙 Voice messages can be up to 5 minutes. Send a shorter one, or type the amount like <code>250 food</code>."
TOO_BIG = "🎙 That recording is over 4 MB. Send a voice message instead, or type the amount like <code>250 food</code>."
EMPTY = "🎙 I couldn't make out any words. Try again, or type the amount like <code>250 food</code>."
NOT_AN_ENTRY = "🤔 I didn't hear an amount there.\nSay it again, e.g. “250 coffee”, or type it like <code>250 food</code>."
VOICE_OFF = "<b>🔌 Voice messages are off</b>\nAdd ELEVENLABS_API_KEY to the web app's environment, then send it again."
WORDS_OFF = "Amounts said in words need ANTHROPIC_API_KEY on the web app; digits work without it."


def escape(text: str) -> str:
    """Telegram HTML: <, > and & only (quotes stay readable)."""
    return _escape(text, quote=False)


def heard_text(transcript: str) -> str:
    shown = transcript if len(transcript) <= HEARD_MAX else transcript[: HEARD_MAX - 1].rstrip() + "…"
    return f"🎙 Heard: <i>{escape(shown)}</i>"


async def download(bot: Bot, file_id: str) -> bytes:
    """The recording's bytes, into memory only (a seam for the tests)."""
    buffer = io.BytesIO()
    await bot.download(file_id, destination=buffer)
    return buffer.getvalue()


async def typing(message: types.Message) -> None:
    """ "typing…" in the chat while the web app works; never fails the handler."""
    with contextlib.suppress(Exception):
        await message.bot.send_chat_action(message.chat.id, ChatAction.TYPING)


def _refusal(exc: Exception) -> str:
    if isinstance(exc, ApiError) and exc.code == "voice_disabled":
        return VOICE_OFF
    if isinstance(exc, ApiError) and exc.code in ("too_long", "too_large", "monthly_limit", "rate_limited", "voice_failed") and exc.message:
        describe(exc, action="voice")  # the log line
        return f"<b>✋ {escape(exc.message)}</b>"
    return describe(exc, action="voice").html()


@router.message(F.voice | F.audio)
async def on_voice(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    media = message.voice or message.audio
    if media is None:
        return
    duration = int(media.duration or 0)
    if duration > MAX_SECONDS:
        await message.answer(TOO_LONG)
        return
    if (media.file_size or 0) > MAX_BYTES:
        await message.answer(TOO_BIG)
        return
    income = await state.get_state() == Flow.income.state  # the answer to /income

    await typing(message)
    try:
        audio = await download(message.bot, media.file_id)
        transcript = await transcribe(api, audio, duration, media.mime_type or "audio/ogg")
    except Exception as exc:  # noqa: BLE001 (every failure gets a specific message)
        await message.answer(_refusal(exc))
        return
    if not transcript:
        await message.answer(EMPTY)
        return
    await message.answer(heard_text(transcript))

    entry = read_spoken(transcript)
    hint = NOT_AN_ENTRY
    if entry is None:
        await typing(message)
        try:
            line = await spoken_entry(api, transcript)
        except ApiError as exc:
            describe(exc, action="voice entry")  # the log line (never the transcript)
            line = None
            if exc.code == "ai_disabled":
                hint = f"{NOT_AN_ENTRY}\n<i>{WORDS_OFF}</i>"
            elif exc.message and exc.status in (429, 502):
                hint = f"<b>✋ {escape(exc.message)}</b>\nType the amount like <code>250 food</code>."
        except Exception as exc:  # noqa: BLE001
            await message.answer(describe(exc, action="voice entry").html())
            return
        entry = parse_entry(line) if line else None
    if entry is None:
        await message.answer(hint)
        return
    await handle_entry(message, state, api, entry, "income" if entry.income or income else "expense")
