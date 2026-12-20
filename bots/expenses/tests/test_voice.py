"""Voice message -> "🎙 Heard" -> the same entry as if typed, against the fake Budget API.

The web app's side (ElevenLabs for the text, Claude for numbers said in words) is a
canned answer here: POST /voice answers with `transcript`, POST /voice/entry with
`spoken[transcript]`. What the bot must get right: the size checks before any
download, one signed call with the recording, the "Heard" line, its own parser first,
the web app only when that can't read it, and then exactly the typed flow.
"""

from __future__ import annotations

import base64
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from expenses_bot.api import BudgetApi
from expenses_bot.handlers import voice
from expenses_bot.handlers.common import Flow
from expenses_bot.money import Entry
from expenses_bot.spoken import read_spoken, tidy

from .fake_budget import SECRET, FakeBudget, Refused
from .tg import button_texts, fake_bot, fake_message, new_state

NB = "\u00a0"
AUDIO = b"OggS" + b"opus-frames" * 20


class VoiceBudget(FakeBudget):
    """FakeBudget + POST /voice and POST /voice/entry with canned answers."""

    transcript: str = ""
    spoken: dict[str, str | None]
    voice_error: Refused | None = None
    entry_error: Refused | None = None

    def route(self, method: str, path: str, query: dict[str, str], body: Any) -> Any:
        if (method, path) == ("POST", "/voice"):
            if self.voice_error:
                raise self.voice_error
            assert base64.b64decode(body["audio"]) == AUDIO
            return {"text": self.transcript, "language": "rus", "seconds": body["duration"]}
        if (method, path) == ("POST", "/voice/entry"):
            if self.entry_error:
                raise self.entry_error
            return {"entry": self.spoken.get(body["text"])}
        return super().route(method, path, query, body)

    def voice_calls(self, path: str = "/voice") -> list[dict[str, Any]]:
        return [c for c in self.calls if c["path"].endswith(f"/budget-bot{path}")]


@pytest.fixture
async def vb():
    fake = VoiceBudget()
    fake.spoken = {}
    server = await fake.start()
    api = BudgetApi(str(server.make_url("")).rstrip("/"), SECRET)
    try:
        yield SimpleNamespace(fake=fake, api=api)
    finally:
        await api.close()
        await server.close()


def voice_message(duration: int = 4, file_size: int = 9_000, *, audio_file: bool = False):
    bot = fake_bot()
    bot.download = AsyncMock(side_effect=lambda file_id, destination: destination.write(AUDIO))
    bot.send_chat_action = AsyncMock()
    message = fake_message(None, bot=bot)
    media = SimpleNamespace(
        file_id="voice-file", duration=duration, file_size=file_size, mime_type="audio/mpeg" if audio_file else "audio/ogg"
    )
    message.voice, message.audio = (None, media) if audio_file else (media, None)
    return message


def texts(message) -> list[str]:
    return [c.args[0] for c in message.answer.call_args_list]


async def say(vb, transcript: str, state=None, **kwargs):
    vb.fake.transcript = transcript
    message = voice_message(**kwargs)
    await voice.on_voice(message, state or new_state(), vb.api)
    return message


# --- the bot's own reading of a transcript ----------------------------------------


@pytest.mark.parametrize(
    ("transcript", "expected"),
    [
        ("250 кофе.", Entry(25000, "кофе")),
        ("250 coffee", Entry(25000, "coffee")),
        ("Плюс 25 000 зарплата.", Entry(2500000, "зарплата", None, True)),
        ("plus 500 refund", Entry(50000, "refund", None, True)),
        ("1,250 groceries", Entry(125000, "groceries")),
        ("15,50 káva", Entry(1550, "káva")),
        ("100 евро обед", Entry(10000, "обед", "EUR")),
        ("100 € oběd", Entry(10000, "oběd", "EUR")),
        ("250 korun káva!", Entry(25000, "káva", "CZK")),
        ("5 dollars tip", Entry(500, "tip", "USD")),
        ("Кофе 250", Entry(25000, "Кофе")),
    ],
)
def test_read_spoken_reads_what_is_typed_alike(transcript, expected):
    assert read_spoken(transcript) == expected


@pytest.mark.parametrize(
    "transcript",
    [
        "Двести пятьдесят кофе",  # words: the web app's job
        "two hundred fifty coffee",
        "dvě stě padesát káva",
        "2 тысячи кофе",  # never 2 CZK
        "1.5 thousand rent",
        "5 a půl kila jablek",
        "250 кофе и 30 булочка",  # two amounts
        "Напомни позвонить маме",
        "",
    ],
)
def test_read_spoken_leaves_the_rest_to_the_web_app(transcript):
    assert read_spoken(transcript) is None


def test_tidy():
    assert tidy("  Плюс 1 250 000 зарплата... ") == "+1250000 зарплата"
    assert tidy("12,50 lunch") == "12,50 lunch"


# --- the flow ----------------------------------------------------------------------


async def test_voice_with_digits_is_an_expense_picker_like_typed(vb):
    message = await say(vb, "250 кофе.")
    message.bot.send_chat_action.assert_awaited()  # typing…
    message.bot.download.assert_awaited_once()
    (call,) = vb.fake.voice_calls()
    assert call["body"]["duration"] == 4 and call["body"]["mime"] == "audio/ogg"
    assert vb.fake.voice_calls("/voice/entry") == []  # read by the bot itself: no Claude

    heard, picker = message.answer.call_args_list
    assert heard.args[0] == "🎙 Heard: <i>250 кофе.</i>"
    assert picker.args[0].startswith(f"💸 <b>250{NB}CZK</b>")
    quick = [c for c in vb.fake.calls if c["path"].endswith("/expenses/quick")][-1]
    assert quick["body"]["text"] == "250 кофе"
    assert button_texts(picker.kwargs["reply_markup"])  # the category picker
    assert vb.fake.expenses() == []


async def test_numbers_in_words_go_through_the_web_app(vb):
    vb.fake.spoken = {"Плюс двадцать пять тысяч зарплата": "+25000 зарплата"}
    message = await say(vb, "Плюс двадцать пять тысяч зарплата")
    (entry_call,) = vb.fake.voice_calls("/voice/entry")
    assert entry_call["body"] == {"text": "Плюс двадцать пять тысяч зарплата"}
    assert texts(message)[0] == "🎙 Heard: <i>Плюс двадцать пять тысяч зарплата</i>"
    assert texts(message)[1].startswith(f"💰 <b>+25{NB}000{NB}CZK</b>")  # income picker
    quick = [c for c in vb.fake.calls if c["path"].endswith("/expenses/quick")][-1]
    assert quick["body"] == {"text": "25000 зарплата", "requireCategory": True, "kind": "income"}


async def test_named_category_and_currency_save_at_once(vb):
    vb.fake.add_account("Euro", "EUR")
    vb.fake.spoken = {"Сто евро еда обед": "100 eur food обед"}
    message = await say(vb, "Сто евро еда обед")
    (row,) = vb.fake.expenses()
    assert (row.amount_minor, row.currency, vb.fake.categories[row.category_id], row.note) == (-10000, "EUR", "Food", "обед")
    assert "Saved" in texts(message)[-1]


async def test_after_income_a_voice_answer_is_income(vb):
    state = new_state()
    await state.set_state(Flow.income)
    await say(vb, "25000 зарплата", state)
    quick = [c for c in vb.fake.calls if c["path"].endswith("/expenses/quick")][-1]
    assert quick["body"]["kind"] == "income"
    assert await state.get_state() is None


async def test_an_audio_file_works_too(vb):
    vb.fake.transcript = "89"
    message = voice_message(audio_file=True)
    await voice.on_voice(message, new_state(), vb.api)
    (call,) = vb.fake.voice_calls()
    assert call["body"]["mime"] == "audio/mpeg"
    assert texts(message)[1].startswith(f"💸 <b>89{NB}CZK</b>")


async def test_not_an_entry_shows_the_transcript_and_the_hint(vb):
    vb.fake.spoken = {"Напомни позвонить маме": None}
    message = await say(vb, "Напомни позвонить маме")
    heard, hint = texts(message)
    assert heard == "🎙 Heard: <i>Напомни позвонить маме</i>"
    assert hint == voice.NOT_AN_ENTRY and "<code>250 food</code>" in hint
    assert not [c for c in vb.fake.calls if "/expenses" in c["path"]]


async def test_a_line_the_parser_cant_read_is_not_an_entry(vb):
    vb.fake.spoken = {"Двести кофе": "two hundred"}
    message = await say(vb, "Двести кофе")
    assert texts(message)[-1] == voice.NOT_AN_ENTRY


async def test_without_claude_digits_still_work_and_words_say_why(vb):
    vb.fake.entry_error = Refused(503, "ai_disabled", "Reading spoken amounts is off: add ANTHROPIC_API_KEY on the server.")
    message = await say(vb, "Двести пятьдесят кофе")
    assert voice.WORDS_OFF in texts(message)[-1]
    await say(vb, "250 кофе")  # the bot's own parser needs no Claude
    assert len(vb.fake.voice_calls("/voice/entry")) == 1


async def test_voice_off_without_elevenlabs(vb):
    vb.fake.voice_error = Refused(503, "voice_disabled", "Voice messages are off: add ELEVENLABS_API_KEY on the server.")
    message = await say(vb, "")
    assert texts(message) == [voice.VOICE_OFF]


async def test_web_app_refusals_are_short(vb):
    vb.fake.voice_error = Refused(
        402, "monthly_limit", "This month's 120 minutes of voice are used up. Raise VOICE_MONTHLY_LIMIT_MINUTES to continue."
    )
    message = await say(vb, "")
    assert texts(message) == ["<b>✋ This month's 120 minutes of voice are used up. Raise VOICE_MONTHLY_LIMIT_MINUTES to continue.</b>"]
    vb.fake.voice_error = None
    vb.fake.fail["/voice"] = (500, {"error": "internal"})
    message = await say(vb, "")
    assert "Something broke" in texts(message)[0]


async def test_over_five_minutes_or_four_mb_is_refused_before_download(vb):
    long = await say(vb, "x", duration=301)
    big = await say(vb, "x", file_size=5 * 1024 * 1024)
    assert texts(long) == [voice.TOO_LONG] and texts(big) == [voice.TOO_BIG]
    long.bot.download.assert_not_awaited()
    big.bot.download.assert_not_awaited()
    assert vb.fake.voice_calls() == []


async def test_silence_and_long_transcripts(vb):
    assert texts(await say(vb, "  ")) == [voice.EMPTY]
    vb.fake.spoken = {}
    message = await say(vb, "слово " * 200)
    heard = texts(message)[0]
    assert heard.endswith("…</i>") and len(heard) < voice.HEARD_MAX + 40


async def test_html_in_a_transcript_is_escaped(vb):
    message = await say(vb, "<b>250</b> & co")
    assert texts(message)[0] == "🎙 Heard: <i>&lt;b&gt;250&lt;/b&gt; &amp; co</i>"
