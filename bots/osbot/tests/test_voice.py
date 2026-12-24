"""Voice messages end to end (Telegram, the download and the web API faked)."""

from __future__ import annotations

import time
from unittest.mock import AsyncMock

import pytest

from osbot import texts
from osbot.api import ApiError, ApiUnreachable, OsbotApi
from osbot.handlers import voice
from osbot.keyboards import UndoCaptureCb

from .conftest import NOTE_ID, SAVED, Tg, bot_message, buttons, fake_api, user_message

AUDIO = b"OggS-fake-opus"
# FakeSession numbers sent messages from 1000; the transcript is the first one.
HEARD_ID = 1000
INBOX_SAVED = {"kind": "inbox", "id": NOTE_ID, "title": "Buy milk tomorrow", "url": "https://os.example/app/inbox", "duplicate": False}
ASK_REPLY = {"status": "done", "conversationId": "c1", "url": "https://os.example/app/assistant/c1", "text": "Rent is due.", "cards": [], "results": [], "notices": []}


def voice_message(duration: int = 7, *, file_size: int = 20_000, **extra) -> dict:
    return {"voice": {"file_id": "v1", "file_unique_id": "u1", "duration": duration, "mime_type": "audio/ogg", "file_size": file_size}, **extra}


@pytest.fixture
def downloads(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    fetch = AsyncMock(return_value=AUDIO)
    monkeypatch.setattr(voice, "download", fetch)
    return fetch


def voice_tg(text: str = "Buy milk tomorrow", **overrides) -> Tg:
    defaults = {
        "transcribe": AsyncMock(return_value={"text": text, "language": "eng", "seconds": 7}),
        "capture": AsyncMock(return_value=INBOX_SAVED),
        "assistant": AsyncMock(return_value=ASK_REPLY),
    }
    return Tg(fake_api(**{**defaults, **overrides}))


async def test_a_voice_message_goes_straight_to_the_assistant_and_saves_nothing(downloads: AsyncMock):
    tg = voice_tg("Is rent due?")
    await tg.send(**voice_message())
    downloads.assert_awaited_once()
    tg.api.transcribe.assert_awaited_once_with(AUDIO, 7, "audio/ogg")
    tg.api.assistant.assert_awaited_once_with("Is rent due?")
    tg.api.capture.assert_not_awaited()
    heard, answer = tg.session.of("SendMessage")
    assert heard.text == "<b>🎙 Heard</b>\nIs rent due?"
    assert heard.reply_parameters.message_id == 1  # under the voice message
    assert buttons(heard.reply_markup) == [(texts.VOICE_SAVE_BUTTON, "vc:save")]
    assert answer.text == "Rent is due."


async def test_the_transcript_is_escaped(downloads: AsyncMock):
    tg = voice_tg("a <b> & c")
    await tg.send(**voice_message())
    assert tg.session.of("SendMessage")[0].text == "<b>🎙 Heard</b>\na &lt;b&gt; &amp; c"


async def test_too_long_is_refused_before_downloading(downloads: AsyncMock):
    tg = voice_tg()
    await tg.send(**voice_message(duration=301))
    downloads.assert_not_awaited()
    tg.api.transcribe.assert_not_awaited()
    assert tg.session.last("SendMessage").text == texts.VOICE_TOO_LONG


async def test_voice_off_says_so_in_one_sentence(downloads: AsyncMock):
    tg = voice_tg(transcribe=AsyncMock(side_effect=ApiError(503, "voice_disabled", "Voice messages are off.")))
    await tg.send(**voice_message())
    assert tg.session.last("SendMessage").text == "🎙 Voice messages are off: add ELEVENLABS_API_KEY on the server."
    tg.api.capture.assert_not_awaited()


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (ApiError(402, "monthly_limit", "This month's 120 minutes of voice are used up."), "voice minutes are used up"),
        (ApiError(502, "voice_failed", "ElevenLabs is busy right now."), "ElevenLabs is busy right now."),
        (ApiUnreachable("down"), "anwar.os isn't answering"),
    ],
)
async def test_refusals_and_failures(downloads: AsyncMock, error: Exception, expected: str):
    tg = voice_tg(transcribe=AsyncMock(side_effect=error))
    await tg.send(**voice_message())
    assert expected in tg.session.last("SendMessage").text
    tg.api.capture.assert_not_awaited()


async def test_nothing_heard(downloads: AsyncMock):
    tg = voice_tg("   ")
    await tg.send(**voice_message())
    assert tg.session.last("SendMessage").text == texts.VOICE_EMPTY
    tg.api.capture.assert_not_awaited()


async def test_save_instead_offers_the_destinations_under_the_transcript():
    tg = voice_tg()
    heard = bot_message("🎙 Heard\nBuy milk tomorrow", message_id=HEARD_ID)
    await tg.press("vc:save", message=heard)
    tg.api.capture.assert_not_awaited()
    offer = tg.session.last("SendMessage")
    assert offer.text == texts.ASK_TARGET
    assert offer.reply_parameters.message_id == HEARD_ID
    assert ("✅ Task", "cap:task") in buttons(offer.reply_markup)

    await tg.press("cap:inbox", message=bot_message("Save this to…", reply_to=heard))
    tg.api.capture.assert_awaited_once_with("inbox", "Buy milk tomorrow", None)


async def test_no_answer_from_the_assistant_keeps_the_words_and_offers_both(downloads: AsyncMock):
    tg = voice_tg(assistant=AsyncMock(side_effect=ApiUnreachable("down")))
    await tg.send(**voice_message())
    assert "anwar.os isn't answering" in tg.session.last("SendMessage").text
    edited = tg.session.last("EditMessageReplyMarkup")
    assert edited.message_id == HEARD_ID
    assert buttons(edited.reply_markup) == [(texts.VOICE_ASK_BUTTON, "vc:ask"), (texts.VOICE_SAVE_BUTTON, "vc:save")]
    tg.api.capture.assert_not_awaited()


async def test_try_again_and_undo_read_the_transcript(downloads: AsyncMock):
    tg = voice_tg()
    heard = bot_message("🎙 Heard\nBuy milk tomorrow", message_id=1000, reply_to=user_message("", message_id=1))
    await tg.press("rt:cap:inbox", message=bot_message("⚠️ anwar.os isn't answering", reply_to=heard))
    tg.api.capture.assert_awaited_once_with("inbox", "Buy milk tomorrow", None)

    data = UndoCaptureCb(kind="inbox", id=NOTE_ID, at=int(time.time())).pack()
    await tg.press(data, message=bot_message("📥 Saved to Inbox\nBuy milk tomorrow", reply_to=heard))
    tg.api.undo_capture.assert_awaited_once_with("inbox", NOTE_ID)
    card = tg.session.last("EditMessageText")
    assert card.text == texts.removed_text(offer_again=True)
    assert ("📝 Note", "cap:note") in buttons(card.reply_markup)

    tg.api.capture.reset_mock()
    tg.api.capture.return_value = SAVED
    await tg.press("cap:task", message=bot_message(texts.removed_text(offer_again=True), reply_to=heard))
    tg.api.capture.assert_awaited_once_with("task", "Buy milk tomorrow", None)


async def test_captioned_ask_goes_to_the_assistant(downloads: AsyncMock):
    tg = voice_tg("Is rent due?")
    await tg.send(**voice_message(caption="/ask", caption_entities=[{"type": "bot_command", "offset": 0, "length": 4}]))
    tg.api.assistant.assert_awaited_once_with("Is rent due?")
    tg.api.capture.assert_not_awaited()
    texts_sent = [m.text for m in tg.session.of("SendMessage")]
    assert texts_sent[0] == "<b>🎙 Heard</b>\nIs rent due?"
    assert texts_sent[-1] == "Rent is due."


async def test_a_spoken_slash_ask_goes_to_the_assistant(downloads: AsyncMock):
    tg = voice_tg("/ask, is rent due?")
    await tg.send(**voice_message())
    tg.api.assistant.assert_awaited_once_with("is rent due?")
    tg.api.capture.assert_not_awaited()


async def test_a_voice_answer_to_the_ask_prompt_goes_to_the_assistant(downloads: AsyncMock):
    tg = voice_tg("What did I spend on food?")
    prompt = bot_message(texts.ASK_PROMPT.replace("<b>", "").replace("</b>", ""))
    await tg.send(**voice_message(), reply_to=prompt)
    tg.api.assistant.assert_awaited_once_with("What did I spend on food?")
    tg.api.capture.assert_not_awaited()


async def test_ask_again_sends_the_transcript_to_the_assistant():
    tg = voice_tg()
    await tg.press("vc:ask", message=bot_message("🎙 Heard\nIs rent due?", message_id=HEARD_ID))
    tg.api.assistant.assert_awaited_once_with("Is rent due?")
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [(texts.VOICE_SAVE_BUTTON, "vc:save")]
    assert tg.session.last("SendMessage").text == "Rent is due."


async def test_a_long_transcript_reaches_the_assistant_whole(downloads: AsyncMock):
    long = "word " * 1000 + "the end"
    tg = voice_tg(long)
    await tg.send(**voice_message())
    shown = tg.session.of("SendMessage")[0].text
    assert "the end" not in shown  # the card shows only the start
    tg.api.assistant.assert_awaited_once_with(long.strip())
    # 🤖 Ask again too.
    tg.api.assistant.reset_mock()
    await tg.press("vc:ask", message=bot_message(shown.replace("<b>", "").replace("</b>", ""), message_id=HEARD_ID))
    tg.api.assistant.assert_awaited_once_with(long.strip())


@pytest.mark.parametrize("action", ["ask", "save"])
async def test_a_button_on_something_else_is_gone(action: str):
    tg = voice_tg()
    await tg.press(f"vc:{action}", message=bot_message("card"))
    tg.api.assistant.assert_not_awaited()
    assert tg.toast().text == texts.GONE


def test_voice_transcript_round_trip():
    assert texts.voice_transcript("🎙 Heard\nline one\nline two") == "line one\nline two"
    assert texts.voice_transcript("🎙 Heard\n  ") is None
    assert texts.voice_transcript("Heard\nx") is None
    assert texts.voice_transcript(None) is None


async def test_transcribe_sends_base64():
    client = OsbotApi("http://web", "x" * 32)
    client._request = AsyncMock(return_value={"text": "hi"})  # type: ignore[method-assign]
    assert await client.transcribe(b"\x00\x01", 3) == {"text": "hi"}
    args = client._request.await_args
    assert args.args == ("POST", "/voice")
    assert args.kwargs["payload"] == {"audio": "AAE=", "mime": "audio/ogg", "duration": 3}


def test_heard_text_fits_one_telegram_message():
    long = "слово " * 2000
    shown = texts.heard_text(long)
    assert len(shown) < 4096
    assert texts.voice_transcript(shown.replace("<b>", "").replace("</b>", "")).endswith("…")
    assert texts.heard_text("short") == "<b>🎙 Heard</b>\nshort"


async def test_saving_a_long_transcript_elsewhere_keeps_all_of_it(downloads: AsyncMock):
    long = "word " * 1000 + "the end"
    tg = voice_tg(long)
    await tg.send(**voice_message())
    shown = tg.session.of("SendMessage")[0].text.replace("<b>", "").replace("</b>", "")
    heard = bot_message(shown, message_id=HEARD_ID, reply_to=user_message("", message_id=1))
    # 📥 Save instead, then 📝 Note: the note gets the whole transcript, not the card's start.
    tg.api.capture.return_value = SAVED
    await tg.press("cap:note", message=bot_message("Save this to…", reply_to=heard))
    tg.api.capture.assert_awaited_once_with("note", long.strip(), None)
