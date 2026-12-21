"""The buttons on a maintenance reminder card (maintenance.py): ✓ Done, ⏰ 1 week / 1 month, ↩ Undo.

✓ Done logs the chore as done today through the web app (which moves the next
due date on per the item's schedule) and swaps the buttons for ↩ Undo. ⏰
snoozes it: the web app keeps the snooze and sends one more card on that day.
↗ Open is a URL button, 📱 Open Maintenance the Mini App (both stay after a snooze).
"""

from __future__ import annotations

from aiogram import Router, types

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..keyboards import only_links
from ..maintenance import (
    SNOOZE_PERIODS,
    MaintenanceCb,
    card_head,
    done_keyboard,
    done_note,
    maintenance_keyboard,
    snoozed_note,
    undone_note,
)
from ..tg import accessible, edit, edit_markup


def _open_url(markup: types.InlineKeyboardMarkup | None) -> str | None:
    for row in markup.inline_keyboard if markup else []:
        for button in row:
            if button.url:
                return button.url
    return None


async def on_maintenance(callback: types.CallbackQuery, callback_data: MaintenanceCb, api: OsbotApi, app_url: str | None = None) -> None:
    cb = callback_data
    if cb.action not in ("d", "u", *SNOOZE_PERIODS) or not cb.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    try:
        if cb.action == "d":
            data = await api.maintenance_done(cb.id)
        elif cb.action == "u":
            data = await api.maintenance_undo(cb.id)
        else:
            data = await api.maintenance_snooze(cb.id, SNOOZE_PERIODS[cb.action])
    except Exception as error:
        problem = describe(error, action=f"maintenance {cb.action}")
        if problem.kind == "gone" and card is not None:
            await edit_markup(card, only_links(card.reply_markup))
        await callback.answer(problem.toast(), show_alert=True)
        return

    head = card_head(card.html_text) if card is not None else ""
    if cb.action == "d":
        if card is not None:
            await edit(card, f"{head}\n\n{done_note(data)}", done_keyboard(data, app_url))
        await callback.answer(f"✓ Done · {data.get('nextLabel') or ''}".rstrip(" ·"))
    elif cb.action == "u":
        if card is not None:
            keyboard = maintenance_keyboard({"id": data["id"], "url": _open_url(card.reply_markup)}, app_url)
            await edit(card, f"{head}\n\n{undone_note(data)}", keyboard)
        await callback.answer("↩ Undone")
    else:
        if card is not None:
            await edit(card, f"{head}\n\n{snoozed_note(data)}", only_links(card.reply_markup))
        await callback.answer(f"⏰ Until {data.get('label') or ''}".rstrip())


def make_router() -> Router:
    router = Router(name="maintenance")
    router.callback_query.register(on_maintenance, MaintenanceCb.filter())
    return router
