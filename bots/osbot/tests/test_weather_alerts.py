"""Rain and air alerts: the card, the loop (every 10 minutes, sent then acked, once), 🔕 Mute today."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.weather_alerts import (
    MUTED_NOTE,
    POLL_EVERY_MINUTES,
    WeatherAlertsMemory,
    alert_keyboard,
    alert_text,
    weather_alerts_once,
)

from .conftest import Tg, bot_message, buttons, fake_api

FORECAST = "https://os.example/app/weather"

RAIN = {
    "key": "rain:2026-12-22T16:45",
    "kind": "rain",
    "emoji": "🌧",
    "title": "Light rain in ~30 min",
    "detail": "16:45–18:00, up to 2 mm · 12°",
    "note": None,
}
AIR = {"key": "air:2026-12-22", "kind": "air", "emoji": "😷", "title": "Air is getting bad", "detail": "AQI 85 (very poor) from 18:00", "note": None}


def due(*alerts):
    return {"today": "2026-12-22", "time": "16:15", "place": "Prague", "alerts": list(alerts), "url": FORECAST}


# --- texts and keyboards -------------------------------------------------------------------


def test_the_card_reads_like_the_spec():
    assert alert_text(RAIN) == "🌧 <b>Light rain in ~30 min</b> · 16:45–18:00, up to 2 mm · 12°"
    assert alert_text(AIR) == "😷 <b>Air is getting bad</b> · AQI 85 (very poor) from 18:00"


def test_an_event_alert_says_which_event_escaped():
    text = alert_text({**RAIN, "note": "Before <Dentist> at 17:30 · Vinohradská 12"})
    assert text.endswith("\n<i>Before &lt;Dentist&gt; at 17:30 · Vinohradská 12</i>")


def test_buttons_forecast_and_mute():
    assert buttons(alert_keyboard(FORECAST)) == [("↗ Forecast", FORECAST), ("🔕 Mute today", "wx:m")]
    assert buttons(alert_keyboard(None)) == [("🔕 Mute today", "wx:m")]


def test_help_mentions_rain_alerts():
    assert "🌧 Rain, snow or a storm about to start" in texts.HELP
    assert "🔕 Mute today" in texts.HELP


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


def loop_api(*alerts, ack=None):
    return SimpleNamespace(
        weather_alerts_due=AsyncMock(return_value=due(*alerts)),
        ack_weather_alerts=ack or AsyncMock(return_value=1),
    )


async def test_each_alert_is_sent_then_acked():
    bot = FakeBot()
    api = loop_api(RAIN, AIR)
    assert await weather_alerts_once(bot, api, 42, WeatherAlertsMemory()) == 2
    assert [m.text for m in bot.sent] == [alert_text(RAIN), alert_text(AIR)]
    assert buttons(bot.sent[0].reply_markup) == [("↗ Forecast", FORECAST), ("🔕 Mute today", "wx:m")]
    assert [c.args[0] for c in api.ack_weather_alerts.await_args_list] == [[RAIN["key"]], [AIR["key"]]]


async def test_the_app_is_asked_every_ten_minutes_not_every_minute():
    clock = SimpleNamespace(now=1000.0)
    api = loop_api()
    memory = WeatherAlertsMemory()
    await weather_alerts_once(FakeBot(), api, 42, memory, lambda: clock.now)
    clock.now += 60
    await weather_alerts_once(FakeBot(), api, 42, memory, lambda: clock.now)
    assert api.weather_alerts_due.await_count == 1
    clock.now += POLL_EVERY_MINUTES * 60
    await weather_alerts_once(FakeBot(), api, 42, memory, lambda: clock.now)
    assert api.weather_alerts_due.await_count == 2


async def test_nothing_due_and_the_app_being_down_are_quiet():
    bot = FakeBot()
    api = loop_api()
    assert await weather_alerts_once(bot, api, 42, WeatherAlertsMemory()) == 0
    api.ack_weather_alerts.assert_not_awaited()
    down = SimpleNamespace(weather_alerts_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_weather_alerts=AsyncMock())
    assert await weather_alerts_once(bot, down, 42, WeatherAlertsMemory()) == 0
    assert bot.sent == []


async def test_an_unsent_alert_is_not_acked():
    api = loop_api(RAIN)
    assert await weather_alerts_once(FakeBot(fail=True), api, 42, WeatherAlertsMemory()) == 0
    api.ack_weather_alerts.assert_not_awaited()


async def test_a_failing_ack_does_not_repeat_the_alert():
    clock = SimpleNamespace(now=1000.0)
    bot = FakeBot()
    api = loop_api(RAIN, ack=AsyncMock(side_effect=ApiUnreachable("down")))
    memory = WeatherAlertsMemory()
    assert await weather_alerts_once(bot, api, 42, memory, lambda: clock.now) == 1
    clock.now += POLL_EVERY_MINUTES * 60
    assert await weather_alerts_once(bot, api, 42, memory, lambda: clock.now) == 0
    assert len(bot.sent) == 1


# --- 🔕 Mute today ----------------------------------------------------------------------------


def card_message():
    return bot_message(
        "🌧 Light rain in ~30 min · 16:45–18:00, up to 2 mm · 12°",
        reply_markup=alert_keyboard(FORECAST).model_dump(exclude_none=True),
    )


async def test_mute_today_mutes_and_keeps_the_forecast_link():
    tg = Tg(fake_api(weather_alerts_mute=AsyncMock(return_value={"mutedOn": "2026-12-22", "label": "Muted until tomorrow"})))
    await tg.press("wx:m", message=card_message())
    tg.api.weather_alerts_mute.assert_awaited_once_with()
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith(f"\n\n{MUTED_NOTE}")
    assert buttons(edited.reply_markup) == [("↗ Forecast", FORECAST)]
    assert tg.toast().text == "🔕 Muted until tomorrow"


async def test_mute_failing_says_so_and_leaves_the_card():
    tg = Tg(fake_api(weather_alerts_mute=AsyncMock(side_effect=ApiError(500, "error", "boom"))))
    await tg.press("wx:m", message=card_message())
    assert tg.toast().show_alert is True
    assert not tg.session.of("EditMessageText")


async def test_an_unknown_action_is_stale():
    tg = Tg(fake_api(weather_alerts_mute=AsyncMock()))
    await tg.press("wx:zzz", message=card_message())
    tg.api.weather_alerts_mute.assert_not_awaited()
    assert tg.toast().text == texts.STALE
