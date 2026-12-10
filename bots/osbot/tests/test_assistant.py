"""/ask, /new and the Confirm / Cancel buttons end to end (Telegram and the web API faked)."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage
from aiogram.types import ForceReply

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.tg import answer_html

from .conftest import Tg, bot_message, buttons, fake_api

URL = "https://os.example/app/assistant/c1"
CARD = {"id": "toolu_01ABCdef", "name": "tasks_create", "title": "Create task", "details": [{"label": "Title", "value": "Buy <milk>"}], "destructive": False}


def reply(text: str = "", **extra) -> dict:
    return {"status": "done", "conversationId": "c1", "url": URL, "text": text, "cards": [], "results": [], "notices": [], **extra}


def assistant_tg(**overrides) -> Tg:
    defaults = {
        "assistant": AsyncMock(return_value=reply("You have **Pay rent** due today.")),
        "assistant_decide": AsyncMock(return_value=reply("Added.", results=[{"id": CARD["id"], "label": "Created task", "summary": "Buy <milk>", "status": "approved"}])),
        "assistant_new": AsyncMock(return_value="c1"),
    }
    return Tg(fake_api(**{**defaults, **overrides}))


# --- routing ----------------------------------------------------------------------------


async def test_ask_sends_the_question_and_renders_the_reply():
    tg = assistant_tg()
    await tg.send("/ask Is rent due?")
    tg.api.assistant.assert_awaited_once_with("Is rent due?")
    assert tg.session.of("SendChatAction")  # typing… while the turn runs
    sent = tg.session.last("SendMessage")
    assert sent.text == "You have <b>Pay rent</b> due today."
    assert sent.reply_markup is None
    tg.api.capture.assert_not_awaited()


async def test_plain_text_still_goes_to_capture():
    tg = assistant_tg()
    await tg.send("Is rent due?")
    tg.api.assistant.assert_not_awaited()
    assert tg.session.last("SendMessage").text == texts.ASK_TARGET


async def test_ask_without_a_question_prompts_and_the_answer_is_asked():
    tg = assistant_tg()
    await tg.send("/ask")
    prompt = tg.session.last("SendMessage")
    assert prompt.text == texts.ASK_PROMPT
    assert isinstance(prompt.reply_markup, ForceReply)
    tg.api.assistant.assert_not_awaited()

    await tg.send("What did I spend on food this month?", reply_to=bot_message(texts.ASK_PROMPT.replace("<b>", "").replace("</b>", "")))
    tg.api.assistant.assert_awaited_once_with("What did I spend on food this month?")
    tg.api.capture.assert_not_awaited()


async def test_new_ends_the_conversation():
    tg = assistant_tg()
    await tg.send("/new")
    tg.api.assistant_new.assert_awaited_once()
    assert tg.session.last("SendMessage").text == texts.ASK_NEW
    tg.api.assistant_new = AsyncMock(return_value=None)
    await tg.send("/new")
    assert tg.session.last("SendMessage").text == texts.ASK_NEW_NONE


async def test_one_question_at_a_time():
    tg = assistant_tg()
    async with tg.dp["asking"]:
        await tg.send("/ask Anything?")
        await tg.press(f"as:y:{CARD['id']}", message=bot_message("card"))
    tg.api.assistant.assert_not_awaited()
    tg.api.assistant_decide.assert_not_awaited()
    assert tg.session.last("SendMessage").text == texts.ASK_BUSY
    assert tg.toast().text == texts.ASK_BUSY


# --- refusals and failures ---------------------------------------------------------------


async def test_refusals_get_their_own_short_messages():
    cases = [
        (ApiError(503, "ai_disabled", "Add ANTHROPIC_API_KEY on the server to switch the assistant on."), "🤖 <b>The assistant is off</b>"),
        (ApiError(402, "monthly_limit", "This month's assistant budget ($10) is used up."), "💸 <b>This month's assistant budget is used up</b>"),
        (ApiError(429, "rate_limited", "That's a lot of messages. Try again in 5 minutes."), "⏳ <b>Slow down a little</b>"),
        (ApiUnreachable("timeout"), "<b>⚠️ anwar.os isn't answering</b>"),
    ]
    for error, start in cases:
        tg = assistant_tg(assistant=AsyncMock(side_effect=error))
        await tg.send("/ask hi")
        assert tg.session.last("SendMessage").text.startswith(start)
    tg = assistant_tg(assistant=AsyncMock(side_effect=ApiError(402, "monthly_limit", "Budget ($10) <used up>.")))
    await tg.send("/ask hi")
    assert tg.session.last("SendMessage").text.endswith("Budget ($10) &lt;used up&gt;.")


async def test_notices_and_empty_replies():
    tg = assistant_tg(assistant=AsyncMock(return_value=reply("Partly done.", status="stopped", notices=[{"tone": "error", "text": "Claude is rate-limited <now>."}])))
    await tg.send("/ask hi")
    assert tg.session.last("SendMessage").text == "Partly done.\n\n⚠️ <i>Claude is rate-limited &lt;now&gt;.</i>"

    tg = assistant_tg(assistant=AsyncMock(return_value=reply("")))
    await tg.send("/ask hi")
    assert tg.session.last("SendMessage").text == texts.ASK_EMPTY


async def test_a_long_reply_comes_in_several_messages():
    long = "\n".join(f"- point {n}: " + "word " * 30 for n in range(60))
    tg = assistant_tg(assistant=AsyncMock(return_value=reply(long)))
    await tg.send("/ask everything")
    sent = tg.session.of("SendMessage")
    assert len(sent) >= 3
    assert all(len(m.text) <= 4096 for m in sent)
    assert sent[0].text.startswith("• point 0:")


# --- confirm cards --------------------------------------------------------------------------


async def test_a_change_comes_as_a_card_with_confirm_and_cancel():
    tg = assistant_tg(assistant=AsyncMock(return_value=reply("Adding it.", status="awaiting_confirmation", cards=[CARD])))
    await tg.send("/ask Add a task: buy milk")
    words, card = tg.session.of("SendMessage")[-2:]
    assert words.text == "Adding it."
    assert card.text == "<i>Confirm this change?</i>\n\n✏️ <b>Create task</b>\nTitle: Buy &lt;milk&gt;"
    assert buttons(card.reply_markup) == [("✅ Confirm", f"as:y:{CARD['id']}"), ("✖️ Cancel", f"as:n:{CARD['id']}"), ("↗ Open chat", URL)]


async def test_several_cards_are_answered_together():
    second = {**CARD, "id": "toolu_02", "title": "Delete note", "details": [], "destructive": True}
    tg = assistant_tg(assistant=AsyncMock(return_value=reply("", status="awaiting_confirmation", cards=[CARD, second])))
    await tg.send("/ask tidy up")
    card = tg.session.last("SendMessage")
    assert card.text.startswith("<i>Confirm these 2 changes?</i>")
    assert "🗑 <b>Delete note</b>" in card.text
    assert [b[0] for b in buttons(card.reply_markup)][:2] == ["✅ Confirm all", "✖️ Cancel all"]
    assert len(tg.session.of("SendMessage")) == 1  # no empty words before the card


async def test_confirm_runs_the_change_and_continues_the_turn():
    tg = assistant_tg()
    await tg.press(f"as:y:{CARD['id']}", message=bot_message("Confirm this change?\n\nCreate task"))
    tg.api.assistant_decide.assert_awaited_once_with("approve", CARD["id"])
    assert tg.toast().text == "Confirming…"
    edits = tg.session.of("EditMessageText")
    assert edits[0].text.endswith(f"<i>{texts.ASK_WORKING}</i>") and edits[0].reply_markup is None
    assert edits[-1].text == "Confirm this change?\n\nCreate task\n\n✅ <b>Created task</b> · Buy &lt;milk&gt;"
    assert edits[-1].reply_markup is None
    assert tg.session.last("SendMessage").text == "Added."


async def test_cancel_declines():
    tg = assistant_tg(assistant_decide=AsyncMock(return_value=reply("OK, left it.", results=[{"id": CARD["id"], "label": "Created task", "summary": "Create task", "status": "declined"}])))
    await tg.press(f"as:n:{CARD['id']}", message=bot_message("card"))
    tg.api.assistant_decide.assert_awaited_once_with("reject", CARD["id"])
    assert tg.session.last("EditMessageText").text == "card\n\n✖️ <b>Cancelled</b>"
    assert tg.session.last("SendMessage").text == "OK, left it."


async def test_a_stale_card_loses_its_buttons():
    tg = assistant_tg(assistant_decide=AsyncMock(side_effect=ApiError(409, "stale", "Already answered.")))
    await tg.press(f"as:y:{CARD['id']}", message=bot_message("card"))
    edited = tg.session.last("EditMessageText")
    assert edited.text == f"card\n\n<i>{texts.ASK_STALE}</i>" and edited.reply_markup is None
    assert not tg.session.of("SendMessage")


async def test_a_failed_tap_puts_the_buttons_back():
    keyboard = {"inline_keyboard": [[{"text": "✅ Confirm", "callback_data": f"as:y:{CARD['id']}"}]]}
    tg = assistant_tg(assistant_decide=AsyncMock(side_effect=ApiUnreachable("down")))
    await tg.press(f"as:y:{CARD['id']}", message=bot_message("card", reply_markup=keyboard))
    restored = tg.session.last("EditMessageText")
    assert restored.text == "card" and buttons(restored.reply_markup) == [("✅ Confirm", f"as:y:{CARD['id']}")]
    assert "isn't answering" in tg.session.last("SendMessage").text


# --- sending HTML safely ------------------------------------------------------------------------


async def test_answer_html_falls_back_to_plain_text():
    calls: list[dict] = []

    async def answer(text, reply_markup=None, **kwargs):
        calls.append({"text": text, **kwargs})
        if len(calls) == 1:
            raise TelegramBadRequest(method=SendMessage(chat_id=1, text=text), message="Bad Request: can't parse entities")
        return "sent"

    message = SimpleNamespace(answer=answer)
    assert await answer_html(message, "<b>Rent</b> &amp; bills") == "sent"
    assert calls[1] == {"text": "Rent & bills", "parse_mode": None}
