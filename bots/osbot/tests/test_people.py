"""People: birthday cards and the Saturday nudge (sent once from their loops), /people and 💬 Talked today."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.brief import brief_text
from osbot.find import icon
from osbot.people import (
    NudgeMemory,
    PeopleCb,
    birthday_keyboard,
    birthday_text,
    birthdays_once,
    lookup_keyboard,
    lookup_text,
    nudge_keyboard,
    nudge_once,
    nudge_text,
)

from .conftest import APP_URL, Tg, bot_message, buttons, fake_api

P1 = "55555555-5555-4555-8555-555555555555"
P2 = "66666666-6666-4666-8666-666666666666"
URL = f"https://os.example/app/people/{P1}"

BIRTHDAY = {
    "id": P1,
    "name": "Anna Nováková",
    "date": "2026-12-24",
    "dateLabel": "Thu 24 Dec",
    "stage": 3,
    "daysLeft": 3,
    "age": 30,
    "late": False,
    "gifts": [
        {"idea": "Climbing chalk bag", "url": "https://shop.example/chalk?a=1&b=2", "price": "CZK 450"},
        {"idea": "Book <Dune>", "url": None, "price": None},
    ],
    "giftsMore": 0,
    "key": f"{P1}:2026-12-24:3",
    "url": URL,
}


def birthday(**changes):
    return {**BIRTHDAY, **changes}


# --- birthday cards ---------------------------------------------------------------------------


def test_the_birthday_card_lists_the_gift_ideas_with_links():
    assert birthday_text(BIRTHDAY) == (
        "🎂 <b>Anna Nováková's birthday is in 3 days</b> · Thu 24 Dec · turns 30\n"
        "\n"
        "🎁 <b>Gift ideas</b>\n"
        '• <a href="https://shop.example/chalk?a=1&amp;b=2">Climbing chalk bag</a> · CZK 450\n'
        "• Book &lt;Dune&gt;"
    )


def test_on_the_day_and_without_ideas_or_a_year():
    today = birthday_text(birthday(daysLeft=0, stage=0, age=None, gifts=[]))
    assert today == "🎂 <b>Anna Nováková's birthday is today!</b>"
    ahead = birthday_text(birthday(gifts=[], giftsMore=0))
    assert "No gift ideas yet" in ahead
    assert "tomorrow" in birthday_text(birthday(daysLeft=1, late=True))
    assert "I was offline then" in birthday_text(birthday(daysLeft=1, late=True))
    assert "+3 more in the app" in birthday_text(birthday(giftsMore=3))


def test_birthday_buttons_open_and_on_the_day_log_the_wishes():
    assert buttons(birthday_keyboard(BIRTHDAY)) == [("↗ Open", URL)]
    assert buttons(birthday_keyboard(birthday(daysLeft=0))) == [("↗ Open", URL), ("💬 Wished Anna", f"pp:tk:{P1}")]
    assert buttons(birthday_keyboard(birthday(url="http://localhost:3000/x"))) == []


def test_birthday_card_nudge_and_overview_open_the_people_mini_app():
    on_the_day = birthday_keyboard(birthday(daysLeft=0), APP_URL)
    assert buttons(on_the_day) == [("↗ Open", URL), ("💬 Wished Anna", f"pp:tk:{P1}"), ("📱 Open People", None)]
    assert on_the_day.inline_keyboard[-1][0].web_app.url == "https://os.example/tg?startapp=people"
    assert buttons(birthday_keyboard(birthday(url="http://localhost:3000/x"), APP_URL)) == [("📱 Open People", None)]
    assert buttons(nudge_keyboard(NUDGE, APP_URL))[-2:] == [("↗ People", "https://os.example/app/people"), ("📱 Open People", None)]
    # Mini Apps need https: none in dev.
    assert ("📱 Open People", None) not in buttons(nudge_keyboard(NUDGE, "http://localhost:3000"))
    # Telegram allows 64 bytes of callback data.
    assert len(PeopleCb(action="tk", id=P1).pack().encode()) <= 64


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
    return {"today": "2026-12-21", "time": "10:00", "reminderTime": "10:00", "items": list(items), "url": "https://os.example/app/people"}


async def test_one_card_per_birthday_each_acked_after_sending():
    second = birthday(id=P2, name="Ben", daysLeft=0, stage=0, age=None, key=f"{P2}:2026-12-21:0")
    bot = FakeBot()
    api = SimpleNamespace(birthdays_due=AsyncMock(return_value=due(second, BIRTHDAY)), ack_birthdays=AsyncMock(return_value=1))
    assert await birthdays_once(bot, api, 42, app_url=APP_URL) == 2
    assert all(buttons(m.reply_markup)[-1] == ("📱 Open People", None) for m in bot.sent)
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🎂 <b>Ben's birthday is today!</b>",
        "🎂 <b>Anna Nováková's birthday is in 3 days</b> · Thu 24 Dec · turns 30",
    ]
    assert [c.args[0] for c in api.ack_birthdays.await_args_list] == [[second["key"]], [BIRTHDAY["key"]]]


async def test_an_unsent_card_is_not_acked_and_a_failing_ack_does_not_repeat_it():
    api = SimpleNamespace(birthdays_due=AsyncMock(return_value=due(BIRTHDAY)), ack_birthdays=AsyncMock())
    assert await birthdays_once(FakeBot(fail=True), api, 42) == 0
    api.ack_birthdays.assert_not_awaited()

    bot = FakeBot()
    failing = SimpleNamespace(
        birthdays_due=AsyncMock(return_value=due(BIRTHDAY)), ack_birthdays=AsyncMock(side_effect=ApiUnreachable("down"))
    )
    sent: set[str] = set()
    assert await birthdays_once(bot, failing, 42, sent) == 1
    assert await birthdays_once(bot, failing, 42, sent) == 0
    assert len(bot.sent) == 1

    down = SimpleNamespace(birthdays_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_birthdays=AsyncMock())
    assert await birthdays_once(FakeBot(), down, 42) == 0


# --- the Saturday nudge ------------------------------------------------------------------------


NUDGE = {
    "due": True,
    "week": "2026-12-14",
    "time": "11:00",
    "people": [
        {"id": P1, "name": "Anna Nováková", "last": "Talked 45 days ago", "cadence": "every month", "overdueDays": 15, "url": URL},
        {"id": P2, "name": "Ben", "last": "No conversation logged yet", "cadence": "every 2 weeks", "overdueDays": 3, "url": "u"},
    ],
    "total": 3,
    "url": "https://os.example/app/people",
}


def test_the_nudge_names_who_and_since_when():
    text = nudge_text(NUDGE)
    assert text.startswith("👋 <b>Time to catch up</b> · 3 people\n\n")
    assert "• <b>Anna Nováková</b> · Talked 45 days ago · <i>every month</i>" in text
    assert "+1 more in the app" in text
    assert buttons(nudge_keyboard(NUDGE)) == [
        ("💬 Anna", f"pp:tk:{P1}"),
        ("💬 Ben", f"pp:tk:{P2}"),
        ("↗ People", "https://os.example/app/people"),
    ]


async def test_the_nudge_goes_out_once_a_week_and_only_when_due():
    bot = FakeBot()
    api = SimpleNamespace(people_nudge_due=AsyncMock(return_value=NUDGE), ack_people_nudge=AsyncMock(side_effect=ApiUnreachable("down")))
    memory = NudgeMemory()
    assert await nudge_once(bot, api, 42, memory) is True
    api.ack_people_nudge.assert_awaited_once_with("2026-12-14")
    # The ack failed, but the bot remembers the week.
    assert await nudge_once(bot, api, 42, memory) is False
    assert len(bot.sent) == 1

    quiet = SimpleNamespace(people_nudge_due=AsyncMock(return_value={**NUDGE, "due": False}), ack_people_nudge=AsyncMock())
    assert await nudge_once(FakeBot(), quiet, 42) is False
    quiet.ack_people_nudge.assert_not_awaited()


# --- /people -----------------------------------------------------------------------------------


PERSON = {
    "kind": "person",
    "query": "anna",
    "person": {
        "id": P1,
        "name": "Anna Nováková",
        "tags": ["friends", "climbing"],
        "birthday": {"label": "24 Dec 1996", "date": "2026-12-24", "dateLabel": "Thu 24 Dec", "daysLeft": 3, "age": 30},
        "last": "Talked 12 days ago",
        "lastOn": "9 Dec 2026",
        "cadence": "every 2 weeks",
        "overdueDays": None,
        "contacts": [
            {"kind": "phone", "label": "Phone", "emoji": "📞", "value": "+420 777 123 456", "href": None},
            {"kind": "telegram", "label": "Telegram", "emoji": "✈️", "value": "@anna_n", "href": "https://t.me/anna_n"},
        ],
        "gifts": [{"idea": "Chalk bag", "url": None, "price": None}],
        "giftsMore": 0,
        "notes": "Met at the JS meetup.",
        "recent": [{"day": "2026-12-09", "dayLabel": "9 Dec", "note": "Coffee at Café Lounge"}],
        "url": URL,
    },
}


def test_a_person_card_has_everything_at_hand():
    text = lookup_text(PERSON)
    assert text.startswith(
        "👤 <b>Anna Nováková</b> · <i>friends, climbing</i>\n🎂 24 Dec 1996 · in 3 days · turns 30\n💬 Talked 12 days ago · every 2 weeks"
    )
    assert "📞 <code>+420 777 123 456</code> · <i>Phone</i>" in text
    assert '✈️ <a href="https://t.me/anna_n">@anna_n</a> · <i>Telegram</i>' in text
    assert "🎁 <b>Gift ideas</b>\n• Chalk bag" in text
    assert "9 Dec · Coffee at Café Lounge" in text
    assert text.endswith("<i>Met at the JS meetup.</i>")
    assert buttons(lookup_keyboard(PERSON)) == [("💬 Talked today", f"pp:tk:{P1}"), ("↗ Open", URL)]
    overdue = {**PERSON, "person": {**PERSON["person"], "overdueDays": 4}}
    assert "<b>4 days overdue</b>" in lookup_text(overdue)


def test_several_matches_become_numbers_and_the_overview_lists_what_is_coming():
    matches = {
        "kind": "matches",
        "query": "an",
        "people": [{"id": P1, "name": "Anna", "meta": "friends", "url": URL}, {"id": P2, "name": "Daniel", "meta": None, "url": "u"}],
        "more": False,
        "url": "https://os.example/app/people",
    }
    assert lookup_text(matches) == "👤 <b>an</b> · 2 matches\n\n<b>1.</b> Anna · <i>friends</i>\n<b>2.</b> Daniel"
    assert buttons(lookup_keyboard(matches)) == [("1", f"pp:op:{P1}"), ("2", f"pp:op:{P2}"), ("↗ People", "https://os.example/app/people")]
    assert "Nobody called “zz”" in lookup_text({**matches, "query": "zz", "people": []})

    overview = {
        "kind": "overview",
        "today": "2026-12-21",
        "birthdays": [{"id": P1, "name": "Anna", "meta": "Thu 24 Dec · turns 30", "url": URL}],
        "overdue": [{"id": P2, "name": "Ben", "meta": "Talked 30 days ago · every 2 weeks", "url": "u"}],
        "total": 5,
        "url": "https://os.example/app/people",
    }
    text = lookup_text(overview)
    assert "🎂 <b>Birthdays</b> · next 30 days\n<b>1.</b> Anna · <i>Thu 24 Dec · turns 30</i>" in text
    assert "👋 <b>Time to catch up</b>\n<b>2.</b> Ben" in text
    assert [b[0] for b in buttons(lookup_keyboard(overview))] == ["1", "2", "↗ People"]
    assert [b[0] for b in buttons(lookup_keyboard(overview, APP_URL))] == ["1", "2", "↗ People", "📱 Open People"]
    # One person's card keeps its own buttons.
    assert buttons(lookup_keyboard(PERSON, APP_URL)) == [("💬 Talked today", f"pp:tk:{P1}"), ("↗ Open", URL)]
    assert "Nobody here yet" in lookup_text({**overview, "birthdays": [], "overdue": [], "total": 0})
    assert "nobody is overdue" in lookup_text({**overview, "birthdays": [], "overdue": []})


async def test_slash_people_looks_up_by_name_and_alone_shows_the_overview():
    tg = Tg(fake_api(people=AsyncMock(return_value=PERSON)))
    await tg.send("/people anna")
    tg.api.people.assert_awaited_once_with("anna")
    sent = tg.session.last("SendMessage")
    assert sent.text.startswith("👤 <b>Anna Nováková</b>")
    overview = {"kind": "overview", "today": "2026-12-21", "birthdays": [], "overdue": [], "total": 3, "url": "https://os.example/app/people"}
    tg.api.people = AsyncMock(return_value=overview)
    await tg.send("/people")
    assert tg.api.people.await_args_list[-1].args == (None,)
    assert buttons(tg.session.last("SendMessage").reply_markup)[-1] == ("📱 Open People", None)


async def test_talked_today_logs_it_and_drops_only_that_button():
    tg = Tg(fake_api(people_talked=AsyncMock(return_value={"id": P1, "name": "Anna Nováková", "added": True, "last": "Talked today"})))
    card = bot_message("👋 Time to catch up · 3 people", reply_markup=nudge_keyboard(NUDGE).model_dump(exclude_none=True))
    await tg.press(f"pp:tk:{P1}", message=card)
    tg.api.people_talked.assert_awaited_once_with(P1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("<i>✓ Talked with Anna today</i>")
    assert buttons(edited.reply_markup) == [("💬 Ben", f"pp:tk:{P2}"), ("↗ People", "https://os.example/app/people")]
    assert tg.toast().text == "✓ Logged · the reminder starts over"


async def test_a_second_talked_tap_replaces_the_note_instead_of_stacking_it():
    tg = Tg(fake_api(people_talked=AsyncMock(return_value={"id": P2, "name": "Ben Black", "added": True, "last": "Talked today"})))
    keyboard = nudge_keyboard(NUDGE).model_dump(exclude_none=True)
    noted = "👋 Time to catch up · 3 people\n\n✓ Talked with Anna today"
    entities = [{"type": "italic", "offset": len("👋 Time to catch up · 3 people\n\n") + 1, "length": len("✓ Talked with Anna today")}]
    await tg.press(f"pp:tk:{P2}", message=bot_message(noted, reply_markup=keyboard, entities=entities))
    edited = tg.session.last("EditMessageText")
    assert edited.text == "👋 Time to catch up · 3 people\n\n<i>✓ Talked with Ben today</i>"

    tg.api.people_talked = AsyncMock(return_value={"id": P2, "name": "Ben Black", "added": False})
    await tg.press(f"pp:tk:{P2}", message=bot_message(edited.text.replace("<i>", "").replace("</i>", ""), entities=entities))
    assert tg.session.last("EditMessageText").text == "👋 Time to catch up · 3 people\n\n<i>✓ Already logged today with Ben</i>"


async def test_a_number_opens_the_card_and_a_deleted_person_explains():
    tg = Tg(fake_api(person=AsyncMock(return_value=PERSON)))
    await tg.press(f"pp:op:{P1}")
    tg.api.person.assert_awaited_once_with(P1)
    assert tg.session.last("SendMessage").text.startswith("👤 <b>Anna Nováková</b>")

    gone = Tg(fake_api(people_talked=AsyncMock(side_effect=ApiError(404, "gone", "That person isn't in People anymore."))))
    await gone.press(f"pp:tk:{P1}")
    assert gone.toast().show_alert is True
    assert "isn't in People anymore" in gone.toast().text


async def test_an_unknown_people_action_is_stale():
    tg = Tg(fake_api(people_talked=AsyncMock()))
    await tg.press(f"pp:zz:{P1}")
    tg.api.people_talked.assert_not_awaited()
    assert tg.toast().text == texts.STALE


# --- elsewhere -----------------------------------------------------------------------------------


def test_help_find_and_the_brief_know_about_people():
    assert "/people" in texts.HELP
    assert "Birthdays 3 days ahead" in texts.HELP
    assert icon("people") == "👤"
    brief = {
        "label": "Thursday 24 Dec",
        "clear": True,
        "birthdays": [
            {"id": P1, "name": "Anna", "age": 30, "gifts": 2, "url": URL},
            {"id": P2, "name": "Ben", "age": None, "gifts": 0, "url": "u"},
        ],
    }
    assert "🎂 <b>Birthday today</b>: Anna (30) · Ben · 🎁 2 gift ideas in the app" in brief_text(brief)
    assert "Birthday today" not in brief_text({"label": "Thursday 24 Dec", "clear": True, "birthdays": []})
