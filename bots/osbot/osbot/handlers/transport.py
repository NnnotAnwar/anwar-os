"""/bus and /tram (the same command): Prague departures, and the buttons on its messages."""

from __future__ import annotations

import logging

from aiogram import Router, types
from aiogram.filters import Command, CommandObject

from .. import texts
from ..api import ApiError, OsbotApi
from ..errors import describe
from ..tg import accessible, edit, plain, typing
from ..transport import MAX_QUERY, OFF, TOO_LONG, UNAVAILABLE, TransportCb, departures_keyboard, departures_text

log = logging.getLogger(__name__)


def _refusal(error: Exception) -> str | None:
    """The web app's own words for departures being off or Golemio being down; None for anything else."""
    if isinstance(error, ApiError) and error.code == "transport_disabled":
        return OFF
    if isinstance(error, ApiError) and error.code == "transport_unavailable":
        return UNAVAILABLE
    return None


async def cmd_bus(message: types.Message, command: CommandObject, api: OsbotApi) -> None:
    query = (command.args or "").strip()
    if len(query) > MAX_QUERY:
        await message.reply(TOO_LONG)
        return
    await typing(message)
    try:
        data = await api.transport(query=query or None)
    except Exception as error:
        await message.answer(_refusal(error) or describe(error, action="transport").html())
        return
    await message.answer(departures_text(data), reply_markup=departures_keyboard(data))


async def on_transport(callback: types.CallbackQuery, callback_data: TransportCb, api: OsbotApi) -> None:
    action, id_ = callback_data.action, callback_data.id
    if action not in ("a", "s", "p") or (action != "a" and not id_):
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    if card is None:
        await callback.answer(texts.TOO_OLD)
        return
    try:
        if action == "s":
            data = await api.transport(stop=id_)
        elif action == "p":
            data = await api.transport(platform=id_)
        else:
            data = await api.transport()
    except Exception as error:
        refusal = _refusal(error)
        await callback.answer(plain(refusal).replace("\n", ". ")[:200] if refusal else describe(error, action="transport").toast(), show_alert=True)
        return
    # The same message, redrawn: a stop's board, the overview, or fresher minutes.
    await edit(card, departures_text(data), departures_keyboard(data))
    await callback.answer(f"Updated {data['time']}" if data.get("time") else None)


def make_router() -> Router:
    router = Router(name="transport")
    router.message.register(cmd_bus, Command("bus", "tram"))
    router.callback_query.register(on_transport, TransportCb.filter())
    return router
