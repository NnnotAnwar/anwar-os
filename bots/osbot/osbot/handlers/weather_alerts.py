"""The 🔕 Mute today button on a rain or air alert (weather_alerts.py).

The web app keeps the muted day (weather_alert_settings.muted_on), so no more
alerts come until tomorrow, also across restarts; the Weather page can unmute.
↗ Forecast is a URL button and stays.
"""

from __future__ import annotations

from aiogram import Router, types

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..keyboards import only_links
from ..tg import accessible, edit
from ..weather_alerts import MUTED_NOTE, WeatherAlertCb, card_head


async def on_weather_alert(callback: types.CallbackQuery, callback_data: WeatherAlertCb, api: OsbotApi) -> None:
    if callback_data.action != "m":
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    try:
        data = await api.weather_alerts_mute()
    except Exception as error:
        await callback.answer(describe(error, action="weather mute").toast(), show_alert=True)
        return
    if card is not None:
        await edit(card, f"{card_head(card.html_text)}\n\n{MUTED_NOTE}", only_links(card.reply_markup))
    await callback.answer(f"🔕 {data.get('label') or 'Muted until tomorrow'}")


def make_router() -> Router:
    router = Router(name="weather_alerts")
    router.callback_query.register(on_weather_alert, WeatherAlertCb.filter())
    return router
