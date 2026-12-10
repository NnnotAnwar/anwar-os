"""The answer to "💶 Tips · …" (tips.py): a reply to the prompt, or a bare amount soon after it."""

from __future__ import annotations

from typing import Any

from aiogram import F, Router, types
from aiogram.filters import Filter, StateFilter

from ..api import ApiError, ApiUnreachable, BudgetApi
from ..errors import describe
from ..tips import TipsCb, TipsMemory, answer_amount, day_label, prompt_day, saved_keyboard, saved_text
from ..ui import show

router = Router(name="tips")


class TipsAnswer(Filter):
    """Passes the day being answered as `tips_day`: the prompt replied to, else a pending prompt for a bare amount."""

    async def __call__(self, message: types.Message, tips: TipsMemory) -> bool | dict[str, Any]:
        reply = message.reply_to_message
        if reply is not None:
            day = prompt_day(reply.text) if reply.from_user and reply.from_user.is_bot else None
            return {"tips_day": day} if day else False
        pending = tips.pending()
        if pending and answer_amount(message.text) is not None:
            return {"tips_day": pending}
        return False


@router.message(StateFilter(None), F.text, ~F.text.startswith("/"), TipsAnswer())
async def on_tips(message: types.Message, tips_day: str, tips: TipsMemory, api: BudgetApi) -> None:
    amount = answer_amount(message.text)
    if amount is None:
        await message.answer("That isn't an amount. Reply with the tips, e.g. <code>850</code>, or <code>0</code> if none.")
        return
    if tips.pending() == tips_day:
        tips.answered()
    if amount == 0:
        await message.answer(f"👍 No tips logged for {day_label(tips_day)}.")
        return
    try:
        saved = await api.save_tips(tips_day, amount)
    except (ApiError, ApiUnreachable) as exc:
        await message.answer(describe(exc, action="save tips").html())
        return
    await message.answer(saved_text(saved), reply_markup=saved_keyboard(saved))


@router.callback_query(TipsCb.filter(F.action == "u"))
async def on_undo(callback: types.CallbackQuery, callback_data: TipsCb, api: BudgetApi) -> None:
    try:
        await api.undo_tips(callback_data.id)
    except ApiError as exc:
        if exc.status != 404:
            await callback.answer(describe(exc, action="undo tips").toast(), show_alert=True)
            return
    except ApiUnreachable as exc:
        await callback.answer(describe(exc, action="undo tips").toast(), show_alert=True)
        return
    await show(callback, "↩ <b>Tips removed.</b>\n<i>Send them again as a reply to the question if you like.</i>")
    await callback.answer()
