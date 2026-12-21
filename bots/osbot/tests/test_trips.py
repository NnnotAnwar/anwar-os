"""Trips: the "you leave tomorrow" card, sent once from the loop, and the brief's trip line."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiUnreachable
from osbot.brief import brief_keyboard, brief_text
from osbot.trips import packing_line, trip_brief_lines, trip_keyboard, trip_text, trips_once

from .conftest import APP_URL, Tg, bot_message, buttons, fake_api

T1 = "99999999-9999-4999-8999-999999999999"
T2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
URL = f"https://os.example/app/trips/{T1}"

ITEM = {
    "id": T1,
    "name": "Lisbon",
    "destinations": "Lisbon · Porto",
    "startsOn": "2027-05-01",
    "dateLabel": "1–8 May 2027",
    "late": False,
    "packing": {"packed": 12, "total": 20},
    "first": {
        "emoji": "🚆",
        "title": "Flight PRG → LIS",
        "day": "2027-05-01",
        "dayLabel": "Sat 1 May",
        "time": "07:15",
        "address": "Václav Havel Airport",
        "bookingRef": "X7K2PQ",
    },
    "documents": [],
    "key": f"{T1}:2027-05-01",
    "url": URL,
}


def item(**changes):
    return {**ITEM, **changes}


# --- the card -----------------------------------------------------------------------------


def test_the_card_has_the_trip_packing_and_the_first_item():
    assert trip_text(ITEM) == (
        "🧳 <b>Lisbon tomorrow</b> · 1–8 May 2027\n"
        "<i>Lisbon · Porto</i>\n"
        "\n"
        "🎒 Packed 12 of 20\n"
        "🚆 Sat 1 May · 07:15 · <b>Flight PRG → LIS</b> · ref <code>X7K2PQ</code>\n"
        "    Václav Havel Airport"
    )


def test_packing_says_all_packed_or_no_list():
    assert packing_line({"packed": 3, "total": 3}) == "🎒 All packed (3)"
    assert packing_line({"packed": 0, "total": 0}) == "🎒 No packing list yet"
    assert packing_line(None) == "🎒 No packing list yet"


def test_document_warnings_and_an_empty_plan():
    text = trip_text(
        item(
            first=None,
            documents=[
                {"name": "Passport", "tone": "bad", "message": "Expires during the trip, on 3 May 2027."},
                {"name": "ID card", "tone": "warn", "message": "Expires 2 months after you return: the rule is 6 months."},
            ],
        )
    )
    assert "🗺 Nothing on the plan yet" in text
    assert "⛔ Passport: Expires during the trip, on 3 May 2027." in text
    assert "⚠️ ID card: Expires 2 months after you return" in text


def test_a_late_card_says_today_and_why():
    text = trip_text(item(late=True))
    assert text.startswith("🧳 <b>Lisbon today</b>")
    assert text.endswith("<i>Due last evening; I was offline then.</i>")


def test_names_are_escaped_and_short():
    text = trip_text(item(name="<Rome> & co " + "x" * 80, first={**ITEM["first"], "title": "<b>"}))
    assert "&lt;Rome&gt; &amp; co" in text
    assert "<b>&lt;b&gt;</b>" in text
    assert len(text) < 500


def test_the_button_opens_the_trip():
    assert buttons(trip_keyboard(ITEM)) == [("↗ Open", URL)]
    assert trip_keyboard(item(url="http://localhost/x")) is None


def test_the_card_also_opens_the_trip_mini_app():
    markup = trip_keyboard(ITEM, APP_URL)
    assert buttons(markup) == [("↗ Open", URL), ("📱 Open Trip", None)]
    assert markup.inline_keyboard[0][1].web_app.url == "https://os.example/tg?startapp=trip"
    # Mini Apps need https: no button in dev, and the card still has its link.
    assert buttons(trip_keyboard(ITEM, "http://localhost:3000")) == [("↗ Open", URL)]
    assert buttons(trip_keyboard(item(url="http://localhost/x"), APP_URL)) == [("📱 Open Trip", None)]


def test_help_mentions_trips():
    assert "The evening before a trip" in texts.HELP


# --- the loop -----------------------------------------------------------------------------


class FakeBot:
    def __init__(self, fail: bool = False):
        self.sent: list[SimpleNamespace] = []
        self.fail = fail

    async def send_message(self, chat_id, text, reply_markup=None):
        if self.fail:
            raise TelegramBadRequest(method=SendMessage(chat_id=chat_id, text=text), message="chat not found")
        self.sent.append(SimpleNamespace(chat_id=chat_id, text=text, reply_markup=reply_markup))
        return self.sent[-1]


def due(*items):
    return {"today": "2027-04-30", "time": "18:00", "reminderTime": "18:00", "items": list(items), "url": "https://os.example/app/trips"}


async def test_one_card_per_trip_each_acked_after_sending():
    second = item(id=T2, name="Vienna", key=f"{T2}:2027-05-01")
    bot = FakeBot()
    api = SimpleNamespace(trips_due=AsyncMock(return_value=due(ITEM, second)), ack_trips=AsyncMock(return_value=1))
    assert await trips_once(bot, api, 42) == 2
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🧳 <b>Lisbon tomorrow</b> · 1–8 May 2027",
        "🧳 <b>Vienna tomorrow</b> · 1–8 May 2027",
    ]
    assert [c.args[0] for c in api.ack_trips.await_args_list] == [[ITEM["key"]], [second["key"]]]


async def test_the_loop_sends_the_mini_app_button_with_the_app_url():
    bot = FakeBot()
    api = SimpleNamespace(trips_due=AsyncMock(return_value=due(ITEM)), ack_trips=AsyncMock(return_value=1))
    assert await trips_once(bot, api, 42, app_url=APP_URL) == 1
    assert buttons(bot.sent[0].reply_markup)[-1] == ("📱 Open Trip", None)


async def test_nothing_due_or_the_app_down_sends_nothing():
    bot = FakeBot()
    api = SimpleNamespace(trips_due=AsyncMock(return_value=due()), ack_trips=AsyncMock())
    assert await trips_once(bot, api, 42) == 0
    down = SimpleNamespace(trips_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_trips=AsyncMock())
    assert await trips_once(bot, down, 42) == 0
    assert bot.sent == []


async def test_an_unsent_card_is_not_acked_and_a_failing_ack_does_not_repeat_it():
    api = SimpleNamespace(trips_due=AsyncMock(return_value=due(ITEM)), ack_trips=AsyncMock())
    assert await trips_once(FakeBot(fail=True), api, 42) == 0
    api.ack_trips.assert_not_awaited()

    bot = FakeBot()
    failing = SimpleNamespace(trips_due=AsyncMock(return_value=due(ITEM)), ack_trips=AsyncMock(side_effect=ApiUnreachable("down")))
    sent: set[str] = set()
    assert await trips_once(bot, failing, 42, sent) == 1
    assert await trips_once(bot, failing, 42, sent) == 0
    assert len(bot.sent) == 1


# --- the morning brief ----------------------------------------------------------------------


TRIP_TODAY = {
    "id": T1,
    "name": "Lisbon",
    "dayLabel": "Day 3 of 8",
    "today": "2027-05-03",
    "items": [
        {"title": "Hotel Lisboa", "kind": "stay", "time": "11:00", "ending": True, "address": ""},
        {"title": "Tram 28 & Alfama", "kind": "activity", "time": "14:00", "ending": False, "address": "Rua A"},
        {"title": "Dinner", "kind": "other", "time": None, "ending": False, "address": ""},
    ],
    "url": URL,
}


def test_the_brief_line_has_the_day_and_today_s_plan():
    assert trip_brief_lines(TRIP_TODAY) == [
        "",
        "🧳 <b>Lisbon</b> · Day 3 of 8",
        "🏨 11:00 Check-out: Hotel Lisboa",
        "📍 14:00 Tram 28 &amp; Alfama",
        "📝 Dinner",
    ]
    assert trip_brief_lines(None) == []
    assert trip_brief_lines({**TRIP_TODAY, "items": []})[-1] == "Nothing on the plan today."
    many = {**TRIP_TODAY, "items": [TRIP_TODAY["items"][2]] * 7}
    assert trip_brief_lines(many)[-1] == "+2 more"


def test_the_brief_shows_the_trip_after_the_weather():
    data = {
        "label": "Monday 3 May",
        "weather": None,
        "events": [],
        "tasks": [],
        "tasksToday": 0,
        "overdue": 0,
        "clear": False,
        "trip": TRIP_TODAY,
    }
    lines = brief_text(data).splitlines()
    assert lines[:3] == ["☀️ <b>Monday 3 May</b>", "", "🧳 <b>Lisbon</b> · Day 3 of 8"]
    assert "🧳" not in brief_text({**data, "trip": None})


BRIEF_ON_A_TRIP = {
    "label": "Monday 3 May",
    "weather": None,
    "events": [],
    "tasks": [],
    "tasksToday": 0,
    "overdue": 0,
    "clear": False,
    "habits": None,
    "trip": TRIP_TODAY,
    "url": "https://os.example/app",
}


def test_during_a_trip_the_brief_opens_the_trip_mini_app():
    markup = brief_keyboard(BRIEF_ON_A_TRIP, APP_URL)
    assert buttons(markup) == [("📱 Open Trip", None), ("↗ Today", "https://os.example/app"), ("🔄 Refresh", "br:ref")]
    assert markup.inline_keyboard[0][0].web_app.url == "https://os.example/tg?startapp=trip"
    # No trip today, or no https: no button.
    assert ("📱 Open Trip", None) not in buttons(brief_keyboard({**BRIEF_ON_A_TRIP, "trip": None}, APP_URL))
    assert ("📱 Open Trip", None) not in buttons(brief_keyboard(BRIEF_ON_A_TRIP, "http://localhost:3000"))
    assert ("📱 Open Trip", None) not in buttons(brief_keyboard(BRIEF_ON_A_TRIP))


async def test_slash_brief_and_refresh_keep_the_trip_button():
    tg = Tg(fake_api(brief=AsyncMock(return_value=BRIEF_ON_A_TRIP)))
    await tg.send("/brief")
    assert ("📱 Open Trip", None) in buttons(tg.session.last("SendMessage").reply_markup)
    await tg.press("br:ref", message=bot_message(brief_text(BRIEF_ON_A_TRIP)))
    assert ("📱 Open Trip", None) in buttons(tg.session.last("EditMessageText").reply_markup)
