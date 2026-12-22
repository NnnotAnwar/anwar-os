"""/people [name] and the People buttons: 💬 Talked today (on birthday cards, the
Saturday nudge and a person's card) and the numbers that open a person's card."""

from __future__ import annotations

import logging

from aiogram import Router, types
from aiogram.filters import Command, CommandObject

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..people import PeopleCb, lookup_keyboard, lookup_text, with_talked_note, without_talked
from ..tg import accessible, edit, typing

log = logging.getLogger(__name__)

MAX_QUERY = 100
TOO_LONG = f"✋ <b>That's too long to look for</b>\nUp to {MAX_QUERY} characters."


async def cmd_people(message: types.Message, command: CommandObject, api: OsbotApi, app_url: str | None = None) -> None:
    query = (command.args or "").strip()
    if len(query) > MAX_QUERY:
        await message.reply(TOO_LONG)
        return
    await typing(message)
    try:
        data = await api.people(query or None)
    except Exception as error:
        await message.answer(describe(error, action="people").html())
        return
    await message.answer(lookup_text(data), reply_markup=lookup_keyboard(data, app_url))


async def on_people(callback: types.CallbackQuery, callback_data: PeopleCb, api: OsbotApi, app_url: str | None = None) -> None:
    if not callback_data.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    if callback_data.action == "tk":
        try:
            data = await api.people_talked(callback_data.id)
        except Exception as error:
            await callback.answer(describe(error, action="people talked").toast(), show_alert=True)
            return
        if card is not None:
            await edit(card, with_talked_note(card.html_text, data), without_talked(card.reply_markup, callback_data.id))
        await callback.answer("✓ Logged · the reminder starts over" if data.get("added", True) else "Already logged today")
        return
    if callback_data.action == "op":
        if card is None:
            await callback.answer(texts.TOO_OLD)
            return
        try:
            data = await api.person(callback_data.id)
        except Exception as error:
            await callback.answer(describe(error, action="person").toast(), show_alert=True)
            return
        # A new message, so the list stays to pick another.
        await card.answer(lookup_text(data), reply_markup=lookup_keyboard(data, app_url))
        await callback.answer()
        return
    await callback.answer(texts.STALE)


def make_router() -> Router:
    router = Router(name="people")
    router.message.register(cmd_people, Command("people"))
    router.callback_query.register(on_people, PeopleCb.filter())
    return router
