"""Price watch: the background run, alert cards sent once, ⏸ Stop watching / ▶ Resume, and /watch."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage
from aiogram.types import ForceReply

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.prices import CHECK_EVERY_MINUTES, PriceCb, PricesMemory, alerts_once, check_once, price_keyboard, price_text, prices_once

from .conftest import Tg, bot_message, buttons, fake_api

W1 = "99999999-9999-4999-8999-999999999999"
W2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
P1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
P2 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
PRODUCT = "https://www.alza.cz/sony-wh-1000xm6-d123.htm"

ALERT = {
    "id": W1,
    "key": f"{W1}:{P1}",
    "reason": "drop",
    "title": "Sony WH-1000XM6",
    "shop": "Alza",
    "priceLabel": "7 990 Kč",
    "deltaLabel": "−1 000",
    "lowest": True,
    "targetLabel": None,
    "url": PRODUCT,
    "appUrl": f"https://os.example/app/prices/{W1}",
}


def alert(**changes):
    return {**ALERT, **changes}


# --- texts and keyboards -------------------------------------------------------------------


def test_the_card_reads_like_the_spec():
    assert price_text(ALERT) == "🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč (−1 000, lowest so far) · Alza"
    assert price_text(alert(lowest=False)) == "🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč (−1 000) · Alza"


def test_target_and_back_in_stock_cards_say_why():
    target = price_text(alert(reason="target", targetLabel="8 000 Kč"))
    assert target == "🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč (−1 000, lowest so far) · Alza\n<i>At or below your 8 000 Kč</i>"
    stock = price_text(alert(reason="stock", deltaLabel=None, lowest=False))
    assert stock == "🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč · Alza\n<i>Back in stock</i>"


def test_titles_are_escaped_and_short():
    text = price_text(alert(title="<Sony> & co " + "x" * 120, shop="A&B"))
    assert "&lt;Sony&gt; &amp; co" in text
    assert text.endswith(" · A&amp;B")
    assert len(text) < 200


def test_buttons_open_the_product_and_stop_watching():
    assert buttons(price_keyboard(ALERT)) == [("↗ Open", PRODUCT), ("⏸ Stop watching", f"pr:s:{W1}")]
    assert buttons(price_keyboard(ALERT, active=False)) == [("↗ Open", PRODUCT), ("▶ Resume", f"pr:r:{W1}")]
    # Telegram allows 64 bytes of callback data.
    assert len(PriceCb(action="r", id=W1).pack().encode()) <= 64


def test_help_mentions_price_watch():
    assert "/watch" in texts.HELP
    assert "A watched price drops" in texts.HELP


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


def loop_api(*items, **extra):
    return SimpleNamespace(
        prices_alerts_due=AsyncMock(return_value={"items": list(items)}),
        ack_prices=AsyncMock(return_value=1),
        prices_check=AsyncMock(return_value={"checked": 2, "due": 3}),
        **extra,
    )


async def test_one_card_per_new_price_each_acked_after_sending():
    second = alert(id=W2, key=f"{W2}:{P2}", title="Lamp", shop="IKEA", reason="stock", deltaLabel=None, lowest=False)
    bot = FakeBot()
    api = loop_api(ALERT, second)
    assert await alerts_once(bot, api, 42) == 2
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🏷 <b>Sony WH-1000XM6</b> · 7 990 Kč (−1 000, lowest so far) · Alza",
        "🏷 <b>Lamp</b> · 7 990 Kč · IKEA",
    ]
    assert [c.args[0] for c in api.ack_prices.await_args_list] == [[ALERT["key"]], [second["key"]]]


async def test_nothing_due_and_the_app_being_down_are_quiet():
    bot = FakeBot()
    api = loop_api()
    assert await alerts_once(bot, api, 42) == 0
    api.ack_prices.assert_not_awaited()
    down = SimpleNamespace(prices_alerts_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_prices=AsyncMock())
    assert await alerts_once(bot, down, 42) == 0
    assert bot.sent == []


async def test_an_unsent_card_is_not_acked_and_a_failing_ack_does_not_repeat_it():
    api = loop_api(ALERT)
    assert await alerts_once(FakeBot(fail=True), api, 42) == 0
    api.ack_prices.assert_not_awaited()

    bot = FakeBot()
    api = loop_api(ALERT)
    api.ack_prices = AsyncMock(side_effect=ApiUnreachable("down"))
    sent: set[str] = set()
    assert await alerts_once(bot, api, 42, sent) == 1
    assert await alerts_once(bot, api, 42, sent) == 0
    assert len(bot.sent) == 1


async def test_a_new_price_of_the_same_watch_is_a_new_card():
    bot = FakeBot()
    sent: set[str] = set()
    await alerts_once(bot, loop_api(ALERT), 42, sent)
    assert await alerts_once(bot, loop_api(alert(key=f"{W1}:{P2}", priceLabel="7 490 Kč", deltaLabel="−500")), 42, sent) == 1
    assert len(bot.sent) == 2


async def test_the_run_is_asked_for_every_few_minutes_not_every_minute():
    clock = SimpleNamespace(now=1000.0)
    api = loop_api()
    memory = PricesMemory()
    assert await check_once(api, memory, lambda: clock.now) is True
    clock.now += 60
    assert await check_once(api, memory, lambda: clock.now) is False
    clock.now += CHECK_EVERY_MINUTES * 60
    assert await check_once(api, memory, lambda: clock.now) is True
    assert api.prices_check.await_count == 2


async def test_a_failed_run_waits_for_the_next_round_and_alerts_still_go_out():
    clock = SimpleNamespace(now=1000.0)
    api = loop_api(ALERT)
    api.prices_check = AsyncMock(side_effect=ApiError(500, "error", "boom"))
    memory = PricesMemory()
    bot = FakeBot()
    assert await prices_once(bot, api, 42, memory, lambda: clock.now) == 1
    clock.now += 60
    await prices_once(bot, api, 42, memory, lambda: clock.now)
    assert api.prices_check.await_count == 1
    assert len(bot.sent) == 1


# --- the buttons ----------------------------------------------------------------------------


def card_message():
    return bot_message(
        "🏷 Sony WH-1000XM6 · 7 990 Kč (−1 000, lowest so far) · Alza",
        reply_markup=price_keyboard(ALERT).model_dump(exclude_none=True),
    )


STATE = {"id": W1, "title": "Sony WH-1000XM6", "active": False, "url": PRODUCT, "appUrl": f"https://os.example/app/prices/{W1}"}


async def test_stop_watching_stops_it_and_offers_resume():
    tg = Tg(fake_api(prices_stop=AsyncMock(return_value=STATE)))
    await tg.press(f"pr:s:{W1}", message=card_message())
    tg.api.prices_stop.assert_awaited_once_with(W1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("\n\n<i>⏸ Stopped watching · no more checks or alerts</i>")
    assert buttons(edited.reply_markup) == [("↗ Open", PRODUCT), ("▶ Resume", f"pr:r:{W1}")]
    assert tg.toast().text == "⏸ Stopped watching"


async def test_resume_watches_again():
    tg = Tg(fake_api(prices_resume=AsyncMock(return_value={**STATE, "active": True})))
    stopped = bot_message(
        "🏷 Sony WH-1000XM6 · 7 990 Kč · Alza\n\n⏸ Stopped watching · no more checks or alerts",
        reply_markup=price_keyboard(ALERT, active=False).model_dump(exclude_none=True),
    )
    await tg.press(f"pr:r:{W1}", message=stopped)
    tg.api.prices_resume.assert_awaited_once_with(W1)
    edited = tg.session.last("EditMessageText")
    assert "Stopped" not in edited.text
    assert edited.text.endswith("<i>▶ Watching again</i>")
    assert buttons(edited.reply_markup) == buttons(price_keyboard(ALERT))


async def test_stop_on_a_deleted_watch_explains_and_drops_the_button():
    tg = Tg(fake_api(prices_stop=AsyncMock(side_effect=ApiError(404, "gone", "That watch isn't there anymore."))))
    await tg.press(f"pr:s:{W1}", message=card_message())
    toast = tg.toast()
    assert toast.show_alert is True
    assert "isn't there anymore" in toast.text
    assert not tg.session.of("EditMessageText")
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [("↗ Open", PRODUCT)]


async def test_an_unknown_action_is_stale():
    tg = Tg(fake_api(prices_stop=AsyncMock()))
    await tg.press(f"pr:zzz:{W1}", message=card_message())
    tg.api.prices_stop.assert_not_awaited()
    assert tg.toast().text == texts.STALE


# --- /watch -------------------------------------------------------------------------------------


WATCHED = {
    "kind": "price",
    "id": W1,
    "title": "Sony WH-1000XM6",
    "url": f"https://os.example/app/prices/{W1}",
    "duplicate": False,
    "detail": "7 990 Kč · Alza · alert at 7 500 Kč",
}


async def test_watch_sends_the_link_and_the_rest_and_shows_the_price():
    tg = Tg(fake_api(capture=AsyncMock(return_value=WATCHED)))
    await tg.send(f"/watch {PRODUCT} 7500")
    tg.api.capture.assert_awaited_once_with("price", f"{PRODUCT} 7500", PRODUCT)
    sent = tg.session.last("SendMessage")
    assert sent.text == "🏷 <b>Watching the price</b>\nSony WH-1000XM6\n<i>7 990 Kč · Alza · alert at 7 500 Kč</i>"


async def test_watch_says_already_watching_and_when_the_price_is_unavailable():
    unavailable = {**WATCHED, "duplicate": True, "detail": "Price unavailable — check manually · IKEA"}
    tg = Tg(fake_api(capture=AsyncMock(return_value=unavailable)))
    await tg.send(f"/watch {PRODUCT}")
    assert tg.session.last("SendMessage").text == "🏷 <b>Already watching</b>\nSony WH-1000XM6\n<i>Price unavailable — check manually · IKEA</i>"


async def test_watch_without_a_link_is_refused_locally_and_alone_asks_for_one():
    tg = Tg(fake_api())
    await tg.send("/watch headphones")
    tg.api.capture.assert_not_awaited()
    assert "not a link" in tg.session.last("SendMessage").text

    await tg.send("/watch")
    prompt = tg.session.last("SendMessage")
    assert prompt.text == texts.prompt_text("watch")
    assert isinstance(prompt.reply_markup, ForceReply)


async def test_the_answer_to_the_watch_prompt_is_watched():
    tg = Tg(fake_api(capture=AsyncMock(return_value=WATCHED)))
    prompt = bot_message(texts.prompt_text("watch").replace("<b>", "").replace("</b>", ""))
    await tg.send(PRODUCT, reply_to=prompt)
    tg.api.capture.assert_awaited_once_with("price", PRODUCT, PRODUCT)


def test_watch_is_a_bot_command():
    from osbot import app

    assert "watch" in [c.command for c in app.COMMANDS]
