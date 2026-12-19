"""/event: a calendar event through capture (the web app parses the date and time)."""

from __future__ import annotations

import time
from unittest.mock import AsyncMock

from aiogram.types import ForceReply

from osbot import texts
from osbot.api import ApiError
from osbot.keyboards import UndoCaptureCb

from .conftest import TARGETS, Tg, bot_message, buttons, fake_api, user_message

EVENT_ID = "55555555-5555-4555-8555-555555555555"
EVENT = {
    "kind": "event",
    "id": EVENT_ID,
    "title": "Dentist",
    "url": f"https://os.example/app/calendar?event={EVENT_ID}",
    "duplicate": False,
    "when": "Tue 22 Dec · 14:00–15:00",
}
WITH_EVENT = {**TARGETS, "targets": [*TARGETS["targets"], {"kind": "event", "label": "Event", "button": "Save as event", "needsUrl": False}]}


def event_tg(**overrides) -> Tg:
    return Tg(fake_api(**{"capture": AsyncMock(return_value=EVENT), "capture_targets": AsyncMock(return_value=WITH_EVENT), **overrides}))


async def test_event_saves_straight_away_with_a_one_line_card():
    tg = event_tg()
    await tg.send("/event Dentist tue 14:00")
    tg.api.capture.assert_awaited_once_with("event", "Dentist tue 14:00", None)
    sent = tg.session.last("SendMessage")
    assert sent.text == "📅 <b>Dentist</b> · Tue 22 Dec · 14:00–15:00"
    assert sent.reply_parameters.message_id == 1
    keys = buttons(sent.reply_markup)
    assert keys[0] == ("↗ Open", EVENT["url"])
    assert keys[1][0] == "↩ Undo" and keys[1][1].startswith(f"cu:event:{EVENT_ID}:")


async def test_event_without_text_asks_and_the_answer_is_saved_as_an_event():
    tg = event_tg()
    await tg.send("/event")
    prompt = tg.session.last("SendMessage")
    assert prompt.text == texts.prompt_text("event")
    assert isinstance(prompt.reply_markup, ForceReply)

    await tg.send("Gym 22.12 18-19:30", reply_to=bot_message(texts.PROMPTS["event"][0] + "\nWhat and when?"))
    tg.api.capture.assert_awaited_once_with("event", "Gym 22.12 18-19:30", None)


async def test_event_is_offered_in_save_this_to():
    tg = event_tg()
    await tg.send("Dentist tue 14:00")
    assert ("📅 Event", "cap:event") in buttons(tg.session.last("SendMessage").reply_markup)

    await tg.press("cap:event", message=bot_message(texts.ASK_TARGET, reply_to=user_message("Dentist tue 14:00")))
    tg.api.capture.assert_awaited_once_with("event", "Dentist tue 14:00", None)
    assert tg.session.last("EditMessageText").text == "📅 <b>Dentist</b> · Tue 22 Dec · 14:00–15:00"


async def test_undo_after_event_says_what_was_removed():
    tg = event_tg()
    data = UndoCaptureCb(kind="event", id=EVENT_ID, at=int(time.time())).pack()
    await tg.press(data, message=bot_message("📅 Dentist · Tue 22 Dec · 14:00–15:00", reply_to=user_message("/event Dentist tue 14:00")))
    tg.api.undo_capture.assert_awaited_once_with("event", EVENT_ID)
    assert tg.session.last("EditMessageText").text == "↩ <b>Removed</b>\n<s>Dentist · Tue 22 Dec · 14:00–15:00</s>"


async def test_an_event_without_a_name_shows_the_apps_explanation():
    tg = event_tg(capture=AsyncMock(side_effect=ApiError(422, "not_captured", "Give the event a name, e.g. “Dentist fri 14:00”.")))
    await tg.send("/event tomorrow 10:00")
    sent = tg.session.last("SendMessage")
    assert "Give the event a name" in sent.text
    assert sent.reply_markup is None


def test_saved_text_without_when_falls_back_to_the_usual_card():
    assert texts.saved_text({"kind": "event", "title": "Dentist"}, "Event") == "📅 <b>Event saved</b>\nDentist"
    assert texts.saved_title("📅 Dentist · Tue 22 Dec · 14:00–15:00") == "Dentist · Tue 22 Dec · 14:00–15:00"
    assert texts.saved_title("📝 Note saved\nMilk") == "Milk"
