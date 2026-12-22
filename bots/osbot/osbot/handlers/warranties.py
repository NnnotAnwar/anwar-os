"""/warranty [name] and the numbers on its matches list that open a purchase's card.

The reminder cards themselves (warranties.py) only carry URL buttons:
🧾 Receipt and ↗ Open.
"""

from __future__ import annotations

from aiogram import Router, types
from aiogram.filters import Command, CommandObject

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..tg import accessible, typing
from ..warranties import WarrantyCb, lookup_keyboard, lookup_text

MAX_QUERY = 100
TOO_LONG = f"✋ <b>That's too long to look for</b>\nUp to {MAX_QUERY} characters."


async def cmd_warranty(message: types.Message, command: CommandObject, api: OsbotApi) -> None:
    query = (command.args or "").strip()
    if len(query) > MAX_QUERY:
        await message.reply(TOO_LONG)
        return
    await typing(message)
    try:
        data = await api.warranties(query or None)
    except Exception as error:
        await message.answer(describe(error, action="warranties").html())
        return
    await message.answer(lookup_text(data), reply_markup=lookup_keyboard(data))


async def on_warranty(callback: types.CallbackQuery, callback_data: WarrantyCb, api: OsbotApi) -> None:
    if callback_data.action != "op" or not callback_data.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD)
        return
    try:
        data = await api.warranty(callback_data.id)
    except Exception as error:
        await callback.answer(describe(error, action="warranty").toast(), show_alert=True)
        return
    # A new message, so the list stays to pick another.
    await card.answer(lookup_text(data), reply_markup=lookup_keyboard(data))
    await callback.answer()


def make_router() -> Router:
    router = Router(name="warranties")
    router.message.register(cmd_warranty, Command("warranty", "warranties"))
    router.callback_query.register(on_warranty, WarrantyCb.filter())
    return router
