"""Rain in 30 minutes: rain, snow, storm and bad-air alerts for the owner's weather place.

Every POLL_EVERY_MINUTES the bot asks the web app which alerts are due
(GET weather/alerts/due). The web app decides everything
(src/modules/weather/osbot.ts): Open-Meteo's 15-minute forecast says rain,
snow or a storm starts within ~45 minutes after two dry hours, or the air
turns poor (European AQI 60+) within two hours; only inside the owner's alert
windows (weekdays 07:00–09:30 and 16:00–20:00 by default, set on the Weather
page) or the hour before a calendar event with a place, never 22:00–07:00,
never on a muted day. Each alert is sent, then acknowledged, so it goes out
once per rain episode (osbot_deliveries kind "rain", key = its start) and
once a day for the air (kind "air"), also across restarts.

A card: "🌧 Light rain in ~30 min · 16:45–18:00, up to 2 mm · 12°" with
↗ Forecast (the Weather page) and 🔕 Mute today (no more alerts until tomorrow).
"""

from __future__ import annotations

import asyncio
import logging
import time
from dataclasses import dataclass, field
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

POLL_EVERY_MINUTES = 10


class WeatherAlertCb(CallbackData, prefix="wx"):
    """m = 🔕 Mute today."""

    action: str


def alert_text(alert: dict[str, Any]) -> str:
    """🌧 <b>Light rain in ~30 min</b> · 16:45–18:00, up to 2 mm · 12°, and the event it's for, if any."""
    head = f"{alert.get('emoji') or '🌧'} <b>{esc(alert.get('title') or '')}</b>"
    if alert.get("detail"):
        head += f" · {esc(alert['detail'])}"
    note = alert.get("note")
    return f"{head}\n<i>{esc(note)}</i>" if note else head


def alert_keyboard(url: str | None) -> InlineKeyboardMarkup:
    """↗ Forecast · 🔕 Mute today."""
    row = [b for b in (url_button("↗ Forecast", url),) if b]
    row.append(InlineKeyboardButton(text="🔕 Mute today", callback_data=WeatherAlertCb(action="m").pack()))
    return InlineKeyboardMarkup(inline_keyboard=[row])


def card_head(text: str) -> str:
    """The card without the note a button added below it (after a blank line)."""
    return text.split("\n\n", 1)[0]


MUTED_NOTE = "<i>🔕 Muted until tomorrow · no more rain or air alerts today</i>"


@dataclass
class WeatherAlertsMemory:
    """When the app was last asked (time.monotonic), and the alerts sent by this process."""

    polled_at: float | None = None
    sent: set[str] = field(default_factory=set)


async def weather_alerts_once(bot: Any, api: Any, chat_id: int, memory: WeatherAlertsMemory, clock=time.monotonic) -> int:
    """Every POLL_EVERY_MINUTES: sends the due alerts, each acked after it's sent. Returns how many.

    `memory.sent` remembers the keys sent by this process, so a failing ack doesn't repeat an alert
    every poll until the bot restarts.
    """
    now = clock()
    if memory.polled_at is not None and now - memory.polled_at < POLL_EVERY_MINUTES * 60:
        return 0
    memory.polled_at = now  # also after a failure: try again next round, not every minute
    try:
        data = await api.weather_alerts_due()
    except Exception:
        log.warning("could not fetch weather alerts", exc_info=True)
        return 0
    count = 0
    for alert in data.get("alerts") or []:
        key = alert.get("key")
        if not key or key in memory.sent:
            continue
        try:
            await send_card(bot, chat_id, alert_text(alert), alert_keyboard(data.get("url")))
        except Exception:
            log.warning("could not send a weather alert", exc_info=True, extra={"key": key})
            continue  # not acked: retried next round
        memory.sent.add(key)
        count += 1
        try:
            await api.ack_weather_alerts([key])
        except Exception:
            log.warning("could not ack a weather alert", exc_info=True, extra={"key": key})
    return count


def weather_alerts_task(bot: Any, api: Any, chat_id: int, memory: WeatherAlertsMemory | None = None) -> asyncio.Task:
    memory = memory if memory is not None else WeatherAlertsMemory()
    return asyncio.create_task(
        every_minute(lambda: weather_alerts_once(bot, api, chat_id, memory), name="weather-alerts"), name="weather-alerts"
    )
