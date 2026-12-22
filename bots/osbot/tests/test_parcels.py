"""Parcels: status cards sent once from the loop (after the tracking check), ✓ Picked up, /parcels,
/parcel and 📦 Parcel offered only for messages with something like a tracking number."""

from __future__ import annotations

import re
from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.keyboards import capture_keyboard
from osbot.parcels import parcel_keyboard, parcel_text, parcels_keyboard, parcels_once, parcels_text
from osbot.targets import FALLBACK, Target

from .conftest import TARGETS, Tg, bot_message, buttons, fake_api

P1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
P2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
TRACK = "https://tracking.packeta.com/en/?id=Z1234567890"
URL = f"https://os.example/app/parcels/{P1}"

# Keep in step with TRACKING_HINT in src/modules/parcels/lib/extract.ts.
TRACKING_HINT = r"\bZ[ -]?\d{3}[ -]?\d{4}[ -]?\d{3}\b|\b[A-Z]{2}\d{9,10}[A-Z]{1,2}\b|\bJJD\d{10,22}\b|\b\d{10,20}\b"

PARCEL = {
    "id": P1,
    "key": f"{P1}:ready_for_pickup",
    "title": "Headphones",
    "carrierLabel": "Zásilkovna",
    "numberLabel": "Z 123 4567 890",
    "status": "ready_for_pickup",
    "statusLabel": "Ready for pickup",
    "line": "Ready for pickup at Z-BOX Anděl · until 28 Dec",
    "detail": "",
    "trackUrl": TRACK,
    "url": URL,
    "open": True,
}


def parcel(**changes):
    return {**PARCEL, **changes}


# --- texts and keyboards -------------------------------------------------------------------


def test_the_card_reads_like_the_spec():
    assert parcel_text(PARCEL).split("\n")[0] == "📦 <b>Headphones</b> · Ready for pickup at Z-BOX Anděl · until 28 Dec"
    assert parcel_text(PARCEL).split("\n")[1] == "Zásilkovna · Z 123 4567 890"


def test_the_carriers_words_come_in_italics_and_escaped():
    text = parcel_text(parcel(status="exception", statusLabel="Needs attention", line="Needs attention", detail="Address  <unknown>"))
    assert "<i>Address &lt;unknown&gt;</i>" in text


def test_buttons_track_and_picked_up():
    assert buttons(parcel_keyboard(PARCEL)) == [("↗ Track", TRACK), ("✓ Picked up", f"pc:p:{P1}")]
    # A carrier without a tracking page: the parcel in the app instead.
    assert buttons(parcel_keyboard(parcel(trackUrl=None))) == [("↗ Open", URL), ("✓ Picked up", f"pc:p:{P1}")]
    # Delivered: nothing left to pick up.
    assert buttons(parcel_keyboard(parcel(status="delivered", open=False))) == [("↗ Track", TRACK)]


def test_help_mentions_parcels():
    assert "/parcel " in texts.HELP and "/parcels" in texts.HELP
    assert "📦" in texts.HELP


def test_the_list_puts_a_number_on_each_and_picks_up_the_ready_ones():
    data = {"items": [PARCEL, parcel(id=P2, title="Book", status="in_transit", statusLabel="On the way", line="On the way · expected tomorrow")], "url": "https://os.example/app/parcels"}
    text = parcels_text(data)
    assert text.startswith("📦 <b>Parcels</b> · 2 on the way · 1 to pick up")
    assert "1. <b>Headphones</b> · Ready for pickup at Z-BOX Anděl · until 28 Dec" in text
    assert "2. <b>Book</b> · On the way · expected tomorrow" in text
    assert buttons(parcels_keyboard(data)) == [("✓ 1 picked up", f"pc:l:{P1}"), ("↗ Open Parcels", "https://os.example/app/parcels")]


def test_an_empty_list_says_how_to_add_one():
    assert "No parcels on the way" in parcels_text({"items": [], "url": "https://os.example/app/parcels"})


# --- the loop ------------------------------------------------------------------------------


class FakeBot:
    def __init__(self, fail: bool = False):
        self.sent: list[SimpleNamespace] = []
        self.fail = fail

    async def send_message(self, chat_id, text, reply_markup=None):
        if self.fail:
            raise TelegramBadRequest(method=SendMessage(chat_id=chat_id, text=text), message="chat not found")
        self.sent.append(SimpleNamespace(chat_id=chat_id, text=text, reply_markup=reply_markup))
        return self.sent[-1]


def loop_api(*items, **overrides):
    api = SimpleNamespace(
        parcels_refresh=AsyncMock(return_value={"due": 1, "checked": 1, "changed": 1}),
        parcels_due=AsyncMock(return_value={"items": list(items)}),
        ack_parcels=AsyncMock(return_value=1),
    )
    for name, value in overrides.items():
        setattr(api, name, value)
    return api


async def test_checks_then_sends_one_card_per_change_each_acked_after_sending():
    second = parcel(id=P2, key=f"{P2}:in_transit", title="Book", status="in_transit", statusLabel="On the way", line="On the way")
    bot = FakeBot()
    api = loop_api(PARCEL, second)
    assert await parcels_once(bot, api, 42) == 2
    api.parcels_refresh.assert_awaited_once()
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "📦 <b>Headphones</b> · Ready for pickup at Z-BOX Anděl · until 28 Dec",
        "📦 <b>Book</b> · On the way",
    ]
    assert [c.args[0] for c in api.ack_parcels.await_args_list] == [[PARCEL["key"]], [second["key"]]]


async def test_a_failed_check_still_sends_what_changed_before():
    bot = FakeBot()
    api = loop_api(PARCEL, parcels_refresh=AsyncMock(side_effect=ApiError(500, "internal", "boom")))
    assert await parcels_once(bot, api, 42) == 1


async def test_nothing_due_sends_nothing_and_the_app_being_down_is_quiet():
    bot = FakeBot()
    api = loop_api()
    assert await parcels_once(bot, api, 42) == 0
    api.ack_parcels.assert_not_awaited()
    down = loop_api(parcels_refresh=AsyncMock(side_effect=ApiUnreachable("down")), parcels_due=AsyncMock(side_effect=ApiUnreachable("down")))
    assert await parcels_once(bot, down, 42) == 0
    assert bot.sent == []


async def test_an_unsent_card_is_not_acked():
    api = loop_api(PARCEL)
    assert await parcels_once(FakeBot(fail=True), api, 42) == 0
    api.ack_parcels.assert_not_awaited()


async def test_a_failing_ack_does_not_repeat_the_card_every_minute():
    bot = FakeBot()
    api = loop_api(PARCEL, ack_parcels=AsyncMock(side_effect=ApiUnreachable("down")))
    sent: set[str] = set()
    assert await parcels_once(bot, api, 42, sent) == 1
    assert await parcels_once(bot, api, 42, sent) == 0
    assert len(bot.sent) == 1


async def test_the_next_status_of_the_same_parcel_is_a_new_card():
    bot = FakeBot()
    sent: set[str] = set()
    await parcels_once(bot, loop_api(parcel(key=f"{P1}:in_transit", status="in_transit")), 42, sent)
    assert await parcels_once(bot, loop_api(PARCEL), 42, sent) == 1
    assert len(bot.sent) == 2


# --- the buttons and commands --------------------------------------------------------------


def card_message():
    return bot_message(
        "📦 Headphones · Ready for pickup at Z-BOX Anděl · until 28 Dec\nZásilkovna · Z 123 4567 890",
        reply_markup=parcel_keyboard(PARCEL).model_dump(exclude_none=True),
    )


PICKED = {**PARCEL, "status": "delivered", "statusLabel": "Picked up", "open": False}


async def test_picked_up_on_a_card_archives_it_and_keeps_the_link():
    tg = Tg(fake_api(parcel_picked_up=AsyncMock(return_value=PICKED)))
    await tg.press(f"pc:p:{P1}", message=card_message())
    tg.api.parcel_picked_up.assert_awaited_once_with(P1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("\n\n<i>✓ Picked up · archived</i>")
    assert buttons(edited.reply_markup) == [("↗ Track", TRACK)]
    assert tg.toast().text == "✓ Headphones picked up · archived"


async def test_picked_up_from_the_list_drops_only_that_button():
    data = {"items": [PARCEL, parcel(id=P2, title="Book")], "url": "https://os.example/app/parcels"}
    tg = Tg(fake_api(parcel_picked_up=AsyncMock(return_value=PICKED)))
    listing = bot_message(parcels_text(data), reply_markup=parcels_keyboard(data).model_dump(exclude_none=True))
    await tg.press(f"pc:l:{P1}", message=listing)
    assert not tg.session.of("EditMessageText")
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [
        ("✓ 2 picked up", f"pc:l:{P2}"),
        ("↗ Open Parcels", "https://os.example/app/parcels"),
    ]


async def test_picked_up_on_a_deleted_parcel_explains_and_drops_the_button():
    tg = Tg(fake_api(parcel_picked_up=AsyncMock(side_effect=ApiError(404, "gone", "That parcel doesn't exist anymore."))))
    await tg.press(f"pc:p:{P1}", message=card_message())
    toast = tg.toast()
    assert toast.show_alert is True
    assert "doesn't exist anymore" in toast.text
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [("↗ Track", TRACK)]


async def test_an_unknown_action_is_stale():
    tg = Tg(fake_api(parcel_picked_up=AsyncMock()))
    await tg.press(f"pc:zz:{P1}", message=card_message())
    tg.api.parcel_picked_up.assert_not_awaited()
    assert tg.toast().text == texts.STALE


async def test_slash_parcels_lists_them():
    data = {"items": [PARCEL], "url": "https://os.example/app/parcels"}
    tg = Tg(fake_api(parcels=AsyncMock(return_value=data)))
    await tg.send("/parcels")
    sent = tg.session.last("SendMessage")
    assert sent.text.startswith("📦 <b>Parcels</b> · 1 on the way · 1 to pick up")
    assert ("✓ 1 picked up", f"pc:l:{P1}") in buttons(sent.reply_markup)


async def test_slash_parcel_saves_straight_away():
    saved = {"kind": "parcel", "id": P1, "title": "Headphones · Zásilkovna · On the way", "url": URL, "duplicate": False}
    tg = Tg(fake_api(capture=AsyncMock(return_value=saved)))
    await tg.send("/parcel Z 123 4567 890 Headphones")
    tg.api.capture.assert_awaited_once_with("parcel", "Z 123 4567 890 Headphones", None)
    reply = tg.session.last("SendMessage")
    assert reply.text.startswith("📦 <b>Parcel saved</b>\nHeadphones · Zásilkovna · On the way")


async def test_slash_parcel_alone_asks_for_the_number():
    tg = Tg(fake_api())
    await tg.send("/parcel")
    assert tg.session.last("SendMessage").text.startswith("<b>📦 New parcel</b>")
    assert texts.prompt_key("📦 New parcel\nSend the tracking number…") == "parcel"


# --- 📦 Parcel among the destinations -------------------------------------------------------------

WITH_PARCEL = (*FALLBACK, Target("parcel", "Parcel", "Save as parcel", pattern=TRACKING_HINT))


def test_parcel_is_offered_only_for_something_like_a_tracking_number():
    kinds = lambda text: [b[1] for b in buttons(capture_keyboard(WITH_PARCEL, has_url=False, text=text))]  # noqa: E731
    assert "cap:parcel" in kinds("Z 123 4567 890 Headphones")
    assert "cap:parcel" in kinds("Vaše zásilka DR1234567890C je připravena k vyzvednutí")
    assert "cap:parcel" in kinds("jjd0123456789012 dhl")
    assert "cap:parcel" not in kinds("Buy milk tomorrow")
    assert "cap:parcel" not in kinds("Call +420 777 123 456")


def test_a_pattern_python_cannot_read_still_offers_the_target():
    broken = (Target("parcel", "Parcel", "Save as parcel", pattern="(?<"),)
    assert ("📦 Parcel", "cap:parcel") in buttons(capture_keyboard(broken, has_url=False, text="hi"))


def test_the_hint_is_plain_regex_both_sides_read():
    re.compile(TRACKING_HINT)


async def test_a_forwarded_shipping_sms_gets_the_parcel_button():
    targets = {**TARGETS, "targets": [*TARGETS["targets"], {"kind": "parcel", "label": "Parcel", "button": "Save as parcel", "needsUrl": False, "pattern": TRACKING_HINT}]}
    tg = Tg(fake_api(capture_targets=AsyncMock(return_value=targets)))
    await tg.send("Zasilkovna: Vase zasilka Z 123 4567 890 je pripravena v Z-BOX Andel do 28.12.")
    assert ("📦 Parcel", "cap:parcel") in buttons(tg.session.last("SendMessage").reply_markup)
    await tg.send("Lunch at noon?")
    assert ("📦 Parcel", "cap:parcel") not in buttons(tg.session.last("SendMessage").reply_markup)
