"""Warranties: "ends soon" cards sent once from the loop, /warranty and the numbers on its list."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.warranties import WarrantyCb, card_keyboard, ends_in, lookup_keyboard, lookup_text, reminder_text, warranties_once

from .conftest import Tg, buttons, fake_api

W1 = "77777777-7777-4777-8777-777777777777"
W2 = "88888888-8888-4888-8888-888888888888"
F1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
URL = f"https://os.example/app/warranties/{W1}"
RECEIPT = f"https://os.example/app/files/file/{F1}"
LIST_URL = "https://os.example/app/warranties"

REMINDER = {
    "id": W1,
    "name": "Dyson V12",
    "shop": "Alza",
    "endsOn": "2027-01-14",
    "dateLabel": "14 Jan 2027",
    "daysLeft": 30,
    "stage": 30,
    "late": False,
    "sendLabel": "15 Dec",
    "purchaseLabel": "Bought 14 Jan 2025 · 12 990 Kč",
    "receiptUrl": RECEIPT,
    "key": f"{W1}:2027-01-14:30",
    "url": URL,
}


def reminder(**changes):
    return {**REMINDER, **changes}


# --- the reminder card ---------------------------------------------------------------------


def test_the_card_reads_like_the_spec():
    assert reminder_text(REMINDER) == "🛡 <b>Warranty on Dyson V12 ends in 30 days</b> · 14 Jan 2027\n<i>Alza · Bought 14 Jan 2025 · 12 990 Kč</i>"
    assert buttons(card_keyboard(REMINDER)) == [("🧾 Receipt", RECEIPT), ("↗ Open", URL)]


def test_ends_in_counts_down():
    assert [ends_in(n) for n in (30, 7, 2, 1, 0, -1)] == ["ends in 30 days", "ends in 7 days", "ends in 2 days", "ends tomorrow", "ends today", "has ended"]


def test_late_and_receiptless_cards_say_so_and_names_are_escaped():
    assert "Meant for 15 Dec; I was offline then." in reminder_text(reminder(late=True, daysLeft=27))
    bare = reminder(receiptUrl=None, shop="")
    assert "No receipt linked yet" in reminder_text(bare)
    assert "<i>Bought 14 Jan 2025 · 12 990 Kč</i>" in reminder_text(bare)
    assert buttons(card_keyboard(bare)) == [("↗ Open", URL)]
    assert "&lt;Fridge&gt; &amp; co" in reminder_text(reminder(name="<Fridge> & co"))


def test_dev_urls_telegram_refuses_get_no_buttons():
    assert card_keyboard(reminder(receiptUrl="http://localhost:3000/app/files/file/x", url="http://localhost:3000/x")) is None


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
    return {"today": "2026-12-15", "time": "10:00", "reminderTime": "10:00", "items": list(items), "url": LIST_URL}


async def test_one_card_per_purchase_each_acked_after_sending():
    second = reminder(id=W2, name="Kettle", daysLeft=7, stage=7, key=f"{W2}:2026-12-22:7")
    bot = FakeBot()
    api = SimpleNamespace(warranties_due=AsyncMock(return_value=due(second, REMINDER)), ack_warranties=AsyncMock(return_value=1))
    assert await warranties_once(bot, api, 42) == 2
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🛡 <b>Warranty on Kettle ends in 7 days</b> · 14 Jan 2027",
        "🛡 <b>Warranty on Dyson V12 ends in 30 days</b> · 14 Jan 2027",
    ]
    assert [c.args[0] for c in api.ack_warranties.await_args_list] == [[second["key"]], [REMINDER["key"]]]


async def test_an_unsent_card_is_not_acked_and_a_failing_ack_does_not_repeat_it():
    api = SimpleNamespace(warranties_due=AsyncMock(return_value=due(REMINDER)), ack_warranties=AsyncMock())
    assert await warranties_once(FakeBot(fail=True), api, 42) == 0
    api.ack_warranties.assert_not_awaited()

    bot = FakeBot()
    failing = SimpleNamespace(warranties_due=AsyncMock(return_value=due(REMINDER)), ack_warranties=AsyncMock(side_effect=ApiUnreachable("down")))
    sent: set[str] = set()
    assert await warranties_once(bot, failing, 42, sent) == 1
    assert await warranties_once(bot, failing, 42, sent) == 0
    assert len(bot.sent) == 1

    down = SimpleNamespace(warranties_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_warranties=AsyncMock())
    assert await warranties_once(FakeBot(), down, 42) == 0


# --- /warranty -------------------------------------------------------------------------------

ITEM = {
    "kind": "item",
    "item": {
        "id": W1,
        "name": "Dyson V12",
        "shop": "Alza",
        "purchaseLabel": "Bought 14 Jan 2025 · 12 990 Kč",
        "endsLabel": "14 Jan 2027",
        "periodLabel": "2 years",
        "tone": "ending",
        "statusLabel": "Ends in 23 days",
        "statusDetail": "Until 14 Jan 2027 · 23 days left",
        "serialNumber": "SN-123<4>",
        "receiptUrl": RECEIPT,
        "otherFiles": 2,
        "url": URL,
    },
}


def test_an_item_card_has_the_dates_and_the_receipt():
    text = lookup_text(ITEM)
    assert text.startswith("🛡 <b>Dyson V12</b> · Ends in 23 days\nUntil 14 Jan 2027 · 23 days left\nAlza · Bought 14 Jan 2025 · 12 990 Kč")
    assert "Covered until <b>14 Jan 2027</b> (2 years)" in text
    assert "Serial <code>SN-123&lt;4&gt;</code>" in text
    assert text.endswith("<i>+2 more files in the app</i>")
    assert buttons(lookup_keyboard(ITEM)) == [("🧾 Receipt", RECEIPT), ("↗ Open", URL)]
    bare = {"kind": "item", "item": {**ITEM["item"], "receiptUrl": None, "otherFiles": 0, "serialNumber": ""}}
    assert lookup_text(bare).endswith("<i>No receipt linked yet.</i>")
    assert buttons(lookup_keyboard(bare)) == [("↗ Open", URL)]


def test_matches_become_numbers_and_the_overview_lists_what_ends_first():
    matches = {
        "kind": "matches",
        "query": "dy",
        "items": [{"id": W1, "name": "Dyson V12", "meta": "Alza · Ends in 23 days", "url": URL}, {"id": W2, "name": "Dyson fan", "meta": "", "url": "u"}],
        "more": 0,
        "url": LIST_URL,
    }
    assert lookup_text(matches).startswith("🛡 <b>dy</b> · 2 matches\n\n<b>1.</b> Dyson V12 · <i>Alza · Ends in 23 days</i>\n<b>2.</b> Dyson fan")
    assert buttons(lookup_keyboard(matches)) == [("1", f"wy:op:{W1}"), ("2", f"wy:op:{W2}"), ("↗ Warranties", LIST_URL)]
    assert "No purchase matches “zz”" in lookup_text({"kind": "none", "query": "zz", "url": LIST_URL})

    overview = {"kind": "overview", "items": matches["items"], "active": 5, "ending": 1, "url": LIST_URL}
    text = lookup_text(overview)
    assert text.startswith("🛡 <b>Warranties</b> · 5 under warranty · 1 ending soon\n\n<b>1.</b> Dyson V12")
    assert "+3 more in the app" in text
    assert "Nothing under warranty yet" in lookup_text({**overview, "items": [], "active": 0, "ending": 0})
    assert len(WarrantyCb(action="op", id=W1).pack().encode()) <= 64


async def test_slash_warranty_looks_up_by_name_and_alone_shows_the_overview():
    tg = Tg(fake_api(warranties=AsyncMock(return_value=ITEM)))
    await tg.send("/warranty dyson")
    tg.api.warranties.assert_awaited_once_with("dyson")
    assert tg.session.last("SendMessage").text.startswith("🛡 <b>Dyson V12</b>")
    await tg.send("/warranty")
    assert tg.api.warranties.await_args_list[-1].args == (None,)
    await tg.send("/warranty " + "x" * 101)
    assert "too long" in tg.session.last("SendMessage").text
    assert tg.api.warranties.await_count == 2


async def test_a_number_opens_the_card_and_a_deleted_purchase_explains():
    tg = Tg(fake_api(warranty=AsyncMock(return_value=ITEM)))
    await tg.press(f"wy:op:{W1}")
    tg.api.warranty.assert_awaited_once_with(W1)
    assert tg.session.last("SendMessage").text.startswith("🛡 <b>Dyson V12</b>")

    gone = Tg(fake_api(warranty=AsyncMock(side_effect=ApiError(404, "gone", "That purchase doesn't exist anymore."))))
    await gone.press(f"wy:op:{W1}")
    assert gone.toast().show_alert is True
    assert "doesn't exist anymore" in gone.toast().text


async def test_an_unknown_warranty_action_is_stale():
    tg = Tg(fake_api(warranty=AsyncMock()))
    await tg.press(f"wy:zz:{W1}")
    tg.api.warranty.assert_not_awaited()
    assert tg.toast().text == texts.STALE


def test_help_knows_about_warranties():
    assert "/warranty" in texts.HELP
    assert "🛡 Warranties ending in 30 and 7 days" in texts.HELP
