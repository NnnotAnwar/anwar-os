"""The buttons on a Lent & borrowed reminder card (loans.py): ✓ Returned, ⏰ 1 week, ↩ Undo.

✓ Returned marks it back today through the web app and swaps the buttons for
↩ Undo (still out again). ⏰ 1 week moves the reminder: the web app sends one
more card that day at 10:00. ↗ Open is a URL button.
"""

from __future__ import annotations

from aiogram import Router, types

from .. import texts
from ..api import OsbotApi
from ..errors import describe
from ..keyboards import only_links
from ..loans import LoanCb, card_head, loan_keyboard, returned_keyboard, returned_note, snoozed_note, undone_note
from ..tg import accessible, edit, edit_markup


def _open_url(markup: types.InlineKeyboardMarkup | None) -> str | None:
    for row in markup.inline_keyboard if markup else []:
        for button in row:
            if button.url:
                return button.url
    return None


async def on_loan(callback: types.CallbackQuery, callback_data: LoanCb, api: OsbotApi) -> None:
    cb = callback_data
    if cb.action not in ("r", "w", "u") or not cb.id:
        await callback.answer(texts.STALE)
        return
    card = accessible(callback)
    try:
        if cb.action == "r":
            data = await api.loan_returned(cb.id)
        elif cb.action == "u":
            data = await api.loan_reopen(cb.id)
        else:
            data = await api.loan_snooze(cb.id)
    except Exception as error:
        problem = describe(error, action=f"loan {cb.action}")
        if problem.kind == "gone" and card is not None:
            await edit_markup(card, only_links(card.reply_markup))
        await callback.answer(problem.toast(), show_alert=True)
        return

    head = card_head(card.html_text) if card is not None else ""
    if cb.action == "r":
        if card is not None:
            await edit(card, f"{head}\n\n{returned_note()}", returned_keyboard({"id": cb.id, "url": data.get("url") or _open_url(card.reply_markup)}))
        await callback.answer("✓ Returned")
    elif cb.action == "u":
        if card is not None:
            await edit(card, f"{head}\n\n{undone_note()}", loan_keyboard({"id": cb.id, "url": data.get("url") or _open_url(card.reply_markup)}))
        await callback.answer("↩ Undone")
    else:
        if card is not None:
            await edit(card, f"{head}\n\n{snoozed_note(data)}", only_links(card.reply_markup))
        await callback.answer(f"⏰ Until {data.get('label') or ''}".rstrip())


def make_router() -> Router:
    router = Router(name="loans")
    router.callback_query.register(on_loan, LoanCb.filter())
    return router
