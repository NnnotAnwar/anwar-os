"""Maintenance: reminder cards sent once from the loop, ✓ Done / ⏰ Snooze / ↩ Undo, the brief and weekly lines."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.brief import brief_text
from osbot.digest import weekly_text
from osbot.maintenance import MaintenanceCb, maintenance_keyboard, maintenance_line, maintenance_once, maintenance_text, when

from .conftest import APP_URL, Tg, bot_message, buttons, fake_api
from .test_brief import BRIEF
from .test_digest import WEEKLY

M1 = "99999999-9999-4999-8999-999999999999"
M2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
LOG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
URL = f"https://os.example/app/maintenance/{M1}"

ITEM = {
    "id": M1,
    "title": "STK",
    "category": "car",
    "categoryLabel": "Car",
    "emoji": "🚗",
    "dueOn": "2026-12-24",
    "dateLabel": "24 Dec 2026",
    "daysLeft": 30,
    "stage": "window",
    "late": False,
    "sendLabel": "24 Nov",
    "scheduleLabel": "Every 2 years",
    "once": False,
    "notes": "",
    "key": f"{M1}:2026-12-24:window",
    "url": URL,
}


def item(**changes):
    return {**ITEM, **changes}


# --- texts and keyboards -------------------------------------------------------------------


def test_the_card_reads_like_the_spec():
    assert maintenance_text(ITEM) == "🚗 <b>STK due in 30 days</b> · 24 Dec 2026\n<i>Car · Every 2 years</i>"


def test_when_counts_down_and_past_the_due_date():
    assert [when(item(daysLeft=n)) for n in (30, 2, 1, 0, -1, -4)] == [
        "due in 30 days",
        "due in 2 days",
        "due tomorrow",
        "due today",
        "overdue by a day",
        "overdue by 4 days",
    ]


def test_late_snoozed_and_noted_cards_say_so():
    assert "Meant for 24 Nov; I was offline then." in maintenance_text(item(late=True, daysLeft=28))
    snoozed = maintenance_text(item(stage="snooze", late=True, daysLeft=-3))
    assert snoozed.startswith("🚗 <b>STK overdue by 3 days</b>")
    assert "⏰ Reminding you again, as asked." in snoozed
    assert "offline" not in snoozed
    noted = maintenance_text(item(notes="Bring the\n\ngreen card <b>"))
    assert noted.endswith("\nBring the green card &lt;b&gt;")


def test_titles_are_escaped_and_short():
    text = maintenance_text(item(title="<Boiler> & co " + "x" * 80))
    assert "&lt;Boiler&gt; &amp; co" in text
    assert len(text) < 300


def test_buttons_done_snooze_and_open():
    assert buttons(maintenance_keyboard(ITEM)) == [
        ("✓ Done", f"mt:d:{M1}"),
        ("⏰ 1 week", f"mt:w:{M1}"),
        ("⏰ 1 month", f"mt:m:{M1}"),
        ("↗ Open", URL),
    ]
    # Telegram allows 64 bytes of callback data.
    assert len(MaintenanceCb(action="u", id=LOG).pack().encode()) <= 64
    assert buttons(maintenance_keyboard(item(url="http://localhost/x")))[-1] == ("⏰ 1 month", f"mt:m:{M1}")


def test_the_card_opens_the_maintenance_mini_app_next_to_the_link():
    markup = maintenance_keyboard(ITEM, APP_URL)
    assert buttons(markup)[-2:] == [("↗ Open", URL), ("📱 Open Maintenance", None)]
    assert markup.inline_keyboard[-1][-1].web_app.url == "https://os.example/tg?startapp=maintenance"
    # Mini Apps need https: none in dev.
    assert ("📱 Open Maintenance", None) not in buttons(maintenance_keyboard(ITEM, "http://localhost:3000"))


def test_help_mentions_maintenance():
    assert "Maintenance coming due" in texts.HELP


# --- the brief and the weekly review ---------------------------------------------------------


LINE = {
    "overdue": 1,
    "due": 1,
    "items": [
        {"title": "STK", "emoji": "🚗", "dueOn": "2026-11-20", "dateLabel": "20 Nov", "overdue": True},
        {"title": "Boiler <service>", "emoji": "🏠", "dueOn": "2026-11-25", "dateLabel": "25 Nov", "overdue": False},
    ],
    "url": "https://os.example/app/maintenance",
}


def test_the_line_counts_and_names_what_is_due():
    assert maintenance_line(LINE) == ["", "🔧 <b>Maintenance</b> · 1 overdue · 1 due today: 🚗 STK 20 Nov, 🏠 Boiler &lt;service&gt; 25 Nov"]
    assert maintenance_line({**LINE, "overdue": 0, "due": 5}, weekly=True)[1].startswith("🔧 <b>Maintenance</b> · 5 due by next Sunday: ")
    assert maintenance_line({**LINE, "overdue": 0, "due": 5}, weekly=True)[1].endswith(" +3")
    assert maintenance_line(None) == []
    assert maintenance_line({**LINE, "items": []}) == []


def test_the_brief_shows_the_line():
    assert "🔧 <b>Maintenance</b> · 1 overdue" in brief_text({**BRIEF, "clear": False, "maintenance": LINE})
    assert "🔧" not in brief_text({**BRIEF, "maintenance": None})


def test_the_weekly_review_shows_the_line():
    assert "🔧 <b>Maintenance</b> · 2 due by next Sunday" in weekly_text({**WEEKLY, "maintenance": {**LINE, "overdue": 0, "due": 2}})
    assert "🔧" not in weekly_text({**WEEKLY, "maintenance": None})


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
    return {"today": "2026-11-24", "time": "10:00", "reminderTime": "10:00", "items": list(items), "url": "https://os.example/app/maintenance"}


async def test_one_card_per_item_in_order_each_acked_after_sending():
    second = item(id=M2, title="Boiler service", emoji="🏠", categoryLabel="Home", daysLeft=0, stage="due", key=f"{M2}:2026-11-24:due")
    bot = FakeBot()
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due(ITEM, second)), ack_maintenance=AsyncMock(return_value=1))
    assert await maintenance_once(bot, api, 42) == 2
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🚗 <b>STK due in 30 days</b> · 24 Dec 2026",
        "🏠 <b>Boiler service due today</b> · 24 Dec 2026",
    ]
    assert [c.args[0] for c in api.ack_maintenance.await_args_list] == [[ITEM["key"]], [second["key"]]]


async def test_the_loop_sends_the_mini_app_button_with_the_app_url():
    bot = FakeBot()
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due(ITEM)), ack_maintenance=AsyncMock(return_value=1))
    assert await maintenance_once(bot, api, 42, app_url=APP_URL) == 1
    assert ("📱 Open Maintenance", None) in buttons(bot.sent[0].reply_markup)


async def test_nothing_due_sends_nothing_and_the_app_being_down_is_quiet():
    bot = FakeBot()
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due()), ack_maintenance=AsyncMock())
    assert await maintenance_once(bot, api, 42) == 0
    api.ack_maintenance.assert_not_awaited()
    down = SimpleNamespace(maintenance_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_maintenance=AsyncMock())
    assert await maintenance_once(bot, down, 42) == 0
    assert bot.sent == []


async def test_an_unsent_card_is_not_acked():
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due(ITEM)), ack_maintenance=AsyncMock())
    assert await maintenance_once(FakeBot(fail=True), api, 42) == 0
    api.ack_maintenance.assert_not_awaited()


async def test_a_failing_ack_does_not_repeat_the_card_every_minute():
    bot = FakeBot()
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due(ITEM)), ack_maintenance=AsyncMock(side_effect=ApiUnreachable("down")))
    sent: set[str] = set()
    assert await maintenance_once(bot, api, 42, sent) == 1
    assert await maintenance_once(bot, api, 42, sent) == 0
    assert len(bot.sent) == 1


async def test_the_due_day_card_still_goes_out_after_the_window_card():
    bot = FakeBot()
    api = SimpleNamespace(maintenance_due=AsyncMock(return_value=due(ITEM)), ack_maintenance=AsyncMock(return_value=1))
    sent: set[str] = set()
    await maintenance_once(bot, api, 42, sent)
    api.maintenance_due = AsyncMock(return_value=due(item(stage="due", daysLeft=0, key=f"{M1}:2026-12-24:due")))
    assert await maintenance_once(bot, api, 42, sent) == 1
    assert len(bot.sent) == 2


# --- the buttons ----------------------------------------------------------------------------


def card_message():
    return bot_message(
        "🚗 STK due in 30 days · 24 Dec 2026\nCar · Every 2 years",
        reply_markup=maintenance_keyboard(ITEM, APP_URL).model_dump(exclude_none=True),
    )


DONE = {"id": M1, "title": "STK", "logId": LOG, "nextDueOn": "2028-11-24", "nextLabel": "Next: 24 Nov 2028", "url": URL}


async def test_done_logs_it_and_offers_undo():
    tg = Tg(fake_api(maintenance_done=AsyncMock(return_value=DONE)))
    await tg.press(f"mt:d:{M1}", message=card_message())
    tg.api.maintenance_done.assert_awaited_once_with(M1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("\n\n<i>✓ Done · Next: 24 Nov 2028</i>")
    assert buttons(edited.reply_markup) == [("↩ Undo", f"mt:u:{LOG}"), ("↗ Open", URL), ("📱 Open Maintenance", None)]
    assert edited.reply_markup.inline_keyboard[-1][0].web_app.url == "https://os.example/tg?startapp=maintenance"
    assert tg.toast().text == "✓ Done · Next: 24 Nov 2028"


async def test_undo_puts_the_date_back_and_the_buttons_too():
    tg = Tg(fake_api(maintenance_undo=AsyncMock(return_value={"id": M1, "title": "STK", "dueOn": "2026-12-24"})))
    done_card = bot_message(
        "🚗 STK due in 30 days · 24 Dec 2026\nCar · Every 2 years\n\n✓ Done · Next: 24 Nov 2028",
        reply_markup={"inline_keyboard": [[{"text": "↩ Undo", "callback_data": f"mt:u:{LOG}"}, {"text": "↗ Open", "url": URL}]]},
    )
    await tg.press(f"mt:u:{LOG}", message=done_card)
    tg.api.maintenance_undo.assert_awaited_once_with(LOG)
    edited = tg.session.last("EditMessageText")
    assert "✓ Done" not in edited.text
    assert edited.text.endswith("<i>↩ Undone · due Thu 24 Dec 2026 again</i>")
    assert buttons(edited.reply_markup) == buttons(maintenance_keyboard(ITEM, APP_URL))
    assert tg.toast().text == "↩ Undone"


async def test_snooze_a_week_or_a_month_keeps_only_the_link():
    snoozed = {"id": M1, "title": "STK", "until": "2026-12-01", "label": "1 Dec", "time": "10:00"}
    tg = Tg(fake_api(maintenance_snooze=AsyncMock(return_value=snoozed)))
    await tg.press(f"mt:m:{M1}", message=card_message())
    tg.api.maintenance_snooze.assert_awaited_once_with(M1, "month")
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("<i>⏰ Snoozed until 1 Dec · I'll remind you then at 10:00</i>")
    # The links stay: ↗ Open and 📱 Open Maintenance.
    assert buttons(edited.reply_markup) == [("↗ Open", URL), ("📱 Open Maintenance", None)]
    assert tg.toast().text == "⏰ Until 1 Dec"

    tg = Tg(fake_api(maintenance_snooze=AsyncMock(return_value=snoozed)))
    await tg.press(f"mt:w:{M1}", message=card_message())
    tg.api.maintenance_snooze.assert_awaited_once_with(M1, "week")


async def test_done_on_a_deleted_item_explains_and_drops_the_buttons():
    tg = Tg(fake_api(maintenance_done=AsyncMock(side_effect=ApiError(404, "gone", "That item doesn't exist anymore."))))
    await tg.press(f"mt:d:{M1}", message=card_message())
    toast = tg.toast()
    assert toast.show_alert is True
    assert "doesn't exist anymore" in toast.text
    assert not tg.session.of("EditMessageText")
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [("↗ Open", URL), ("📱 Open Maintenance", None)]


async def test_an_unknown_action_is_stale():
    tg = Tg(fake_api(maintenance_done=AsyncMock()))
    await tg.press(f"mt:zzz:{M1}", message=card_message())
    tg.api.maintenance_done.assert_not_awaited()
    assert tg.toast().text == texts.STALE
