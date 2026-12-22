"""/parcels and ✓ Picked up on a parcel card (parcels.py) or the /parcels list.

✓ Picked up marks the parcel done through the web app, which archives it; the
card keeps only its links. /parcel <number> [label] is a capture command
(handlers/capture.py), like /task.
"""

from __future__ import annotations

from aiogram import Router, types
from aiogram.filters import Command

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..keyboards import only_links
from ..parcels import ParcelCb, parcels_keyboard, parcels_text, picked_up_note
from ..tg import accessible, edit, edit_markup, typing


async def cmd_parcels(message: types.Message, api: OsbotApi) -> None:
    await typing(message)
    try:
        data = await api.parcels()
    except Exception as error:
        await message.answer(describe(error, action="parcels").html())
        return
    await message.answer(parcels_text(data), reply_markup=parcels_keyboard(data))


def _without(markup: types.InlineKeyboardMarkup | None, parcel_id: str) -> types.InlineKeyboardMarkup | None:
    """The /parcels keyboard without the ✓ button of a parcel that was just picked up."""
    if markup is None:
        return None
    rows = []
    for row in markup.inline_keyboard:
        kept = []
        for button in row:
            if button.callback_data == ParcelCb(action="l", id=parcel_id).pack():
                continue
            kept.append(button)
        if kept:
            rows.append(kept)
    return types.InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


async def on_parcel(callback: types.CallbackQuery, callback_data: ParcelCb, api: OsbotApi) -> None:
    cb = callback_data
    if cb.action not in ("p", "l") or not cb.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    try:
        data = await api.parcel_picked_up(cb.id)
    except Exception as error:
        problem = describe(error, action="parcel picked up")
        if problem.kind == "gone" and card is not None:
            await edit_markup(card, only_links(card.reply_markup) if cb.action == "p" else _without(card.reply_markup, cb.id))
        await callback.answer(problem.toast(), show_alert=True)
        return
    if card is not None:
        if cb.action == "p":
            await edit(card, f"{card.html_text}\n\n{picked_up_note()}", only_links(card.reply_markup))
        else:
            await edit_markup(card, _without(card.reply_markup, cb.id))
    await callback.answer(f"✓ {data.get('title') or 'Parcel'} picked up · archived")


def make_router() -> Router:
    router = Router(name="parcels")
    router.message.register(cmd_parcels, Command("parcels"))
    router.callback_query.register(on_parcel, ParcelCb.filter())
    return router
