"""The buttons on a price alert card (prices.py): ⏸ Stop watching and ▶ Resume.

⏸ Stop watching stops the watch in the web app (no more checks or alerts; it
stays in Price watch, stopped) and swaps the button for ▶ Resume. ↗ Open is a
URL button to the product page.
"""

from __future__ import annotations

from aiogram import Router, types

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..keyboards import only_links
from ..prices import RESUMED_NOTE, STOPPED_NOTE, PriceCb, card_head, price_keyboard
from ..tg import accessible, edit, edit_markup


async def on_price(callback: types.CallbackQuery, callback_data: PriceCb, api: OsbotApi) -> None:
    cb = callback_data
    if cb.action not in ("s", "r") or not cb.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    try:
        data = await (api.prices_stop(cb.id) if cb.action == "s" else api.prices_resume(cb.id))
    except Exception as error:
        problem = describe(error, action=f"price watch {cb.action}")
        if problem.kind == "gone" and card is not None:
            await edit_markup(card, only_links(card.reply_markup))
        await callback.answer(problem.toast(), show_alert=True)
        return

    stopped = cb.action == "s"
    if card is not None:
        head = card_head(card.html_text)
        keyboard = price_keyboard({"id": data["id"], "url": data.get("url")}, active=not stopped)
        await edit(card, f"{head}\n\n{STOPPED_NOTE if stopped else RESUMED_NOTE}", keyboard)
    await callback.answer("⏸ Stopped watching" if stopped else "▶ Watching again")


def make_router() -> Router:
    router = Router(name="prices")
    router.callback_query.register(on_price, PriceCb.filter())
    return router
