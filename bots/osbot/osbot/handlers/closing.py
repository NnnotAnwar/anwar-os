"""/closing and the closing list's buttons (closing.py): tick an item, refresh."""

from __future__ import annotations

from aiogram import Router, types
from aiogram.filters import Command

from .. import texts
from ..api import ApiError, OsbotApi
from ..closing import ClosingCb, closing_keyboard, closing_text
from ..errors import describe
from ..tg import accessible, edit, typing


async def cmd_closing(message: types.Message, api: OsbotApi) -> None:
    await typing(message)
    try:
        card = await api.closing()
    except Exception as error:
        await message.answer(describe(error, action="closing").html())
        return
    await message.answer(closing_text(card), reply_markup=closing_keyboard(card) if card.get("ready") else None)


async def on_closing(callback: types.CallbackQuery, callback_data: ClosingCb, api: OsbotApi) -> None:
    message = accessible(callback)
    if message is None:
        await callback.answer(texts.STALE)
        return
    toast, confirm = None, False
    try:
        if callback_data.action == "t":
            card = await api.toggle_closing(callback_data.line, callback_data.d or None)
        elif callback_data.action == "S":
            card, toast = await api.reset_closing(callback_data.d or None), "Started over: nothing ticked."
        else:
            card = await api.closing()
            confirm = callback_data.action == "s"
    except ApiError as error:
        if error.status != 409:
            await callback.answer(describe(error, action="closing").toast(), show_alert=True)
            return
        # The note changed since this card was drawn: show it as it is now.
        card, toast = await api.closing(), "The list changed in the note."
    except Exception as error:
        await callback.answer(describe(error, action="closing").toast(), show_alert=True)
        return
    markup = closing_keyboard(card, confirm_reset=confirm) if card.get("ready") else None
    await edit(message, closing_text(card), markup)
    await callback.answer(toast)


def make_router() -> Router:
    router = Router(name="closing")
    router.message.register(cmd_closing, Command("closing"))
    router.callback_query.register(on_closing, ClosingCb.filter())
    return router
