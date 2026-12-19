"""/transfer: money between the owner's own Budget accounts.

    /transfer 2000 savings          from the default account to the one named "savings"
    /transfer 2000 cash → savings   both named (also ->, >, "to", "from cash to savings")
    /transfer 2000                  account picker (also when the name matches nothing)
    /transfer                       asks for "2000 savings" first

Budget matches the words (name, then kind) and does the transfer with its own action,
so it stays out of spending and income. The card has ↩️ Undo, which deletes both legs.
Picker and Undo buttons carry everything they need, so they keep working after a restart.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass

from aiogram import Router, types
from aiogram.filters import Command, CommandObject, StateFilter
from aiogram.fsm.context import FSMContext

from .. import categories, keyboards, render
from ..api import ApiError, BudgetApi, Transfer, TransferDraft
from ..errors import describe
from ..keyboards import TransferCb, TransferUndoCb, full_id
from ..money import parse_entry
from ..ui import show
from .common import Flow, end_flow

log = logging.getLogger(__name__)
router = Router(name="transfer")

_ARROW = re.compile(r"\s*(?:→|->|=>|>|\bto\b)\s*", re.IGNORECASE)
_FROM = re.compile(r"^from\s+", re.IGNORECASE)
MAX_USED = 20


@dataclass(frozen=True)
class TransferRequest:
    amount_minor: int
    currency: str | None
    source: str | None  # words naming the account it leaves; None = the default account
    target: str | None  # words naming the account it goes to; None = ask


def parse_transfer(text: str | None) -> TransferRequest | None:
    """ "2000 savings" / "2000 cash → savings" / "2000 from cash to savings" / "2000"; None without an amount."""
    entry = parse_entry(text)
    if entry is None:
        return None
    source, target = None, None
    if entry.text:
        route = _FROM.sub("", entry.text)
        parts = _ARROW.split(route, maxsplit=1)
        if len(parts) == 2:
            source, target = parts[0].strip() or None, parts[1].strip() or None
        else:
            target = entry.text.strip() or None
    return TransferRequest(entry.amount_minor, entry.currency, source, target)


async def _reply(message: types.Message, result: Transfer | TransferDraft) -> None:
    if isinstance(result, Transfer):
        await message.answer(render.transfer_card(result), reply_markup=keyboards.transfer_actions(result.id))
        return
    draft = result
    await message.answer(
        render.transfer_picker(draft),
        reply_markup=keyboards.transfer_picker(draft.accounts, draft.source.id, draft.amount_minor),
    )


async def _transfer(message: types.Message, api: BudgetApi, text: str | None) -> None:
    request = parse_transfer(text)
    if request is None:
        await message.answer(render.invalid_transfer())
        return
    try:
        result = await api.transfer(request.amount_minor, currency=request.currency, source=request.source, target=request.target)
    except Exception as exc:
        await message.answer(describe(exc, action="transfer").html())
        return
    await _reply(message, result)


@router.message(Command("transfer"))
async def cmd_transfer(message: types.Message, command: CommandObject, state: FSMContext, api: BudgetApi) -> None:
    await end_flow(state)
    if not command.args:
        await state.set_state(Flow.transfer)
        await message.answer(render.ask_transfer())
        return
    await _transfer(message, api, command.args)


@router.message(StateFilter(Flow.transfer))
async def process_transfer(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    """The message after a bare /transfer: "2000 savings". Not a transfer: a hint, and the question stays open."""
    if parse_transfer(message.text) is None:
        await message.answer(render.invalid_transfer() + "\nOr send /cancel.")
        return
    await end_flow(state)
    await _transfer(message, api, message.text)


# --- picker and undo ---------------------------------------------------------------


async def _claim(state: FSMContext, message_id: int) -> bool:
    """Marks a picker as used; False when it already was (a double tap must not move the money twice)."""
    used: list[int] = list((await state.get_data()).get("transfers_used", []))
    if message_id in used:
        return False
    await state.update_data(transfers_used=[*used, message_id][-MAX_USED:])
    return True


async def _release(state: FSMContext, message_id: int) -> None:
    used = [m for m in (await state.get_data()).get("transfers_used", []) if m != message_id]
    await state.update_data(transfers_used=used)


@router.callback_query(TransferCb.filter())
async def on_transfer_pick(callback: types.CallbackQuery, callback_data: TransferCb, state: FSMContext, api: BudgetApi) -> None:
    if callback_data.to == "x":
        await show(callback, "Cancelled. Nothing was moved.")
        await callback.answer()
        return
    message_id = callback.message.message_id if callback.message is not None else 0
    try:
        accounts = (await api.setup(fresh=True)).accounts
    except Exception as exc:
        await callback.answer(describe(exc, action="load accounts").toast(), show_alert=True)
        return
    source = next((a for a in accounts if categories.token(a["id"]) == callback_data.frm), None)
    target = next((a for a in accounts if categories.token(a["id"]) == callback_data.to), None)
    if source is None or target is None or callback_data.amount <= 0:
        await callback.answer(render.stale() + " Send /transfer again.", show_alert=True)
        return
    if not await _claim(state, message_id):
        await callback.answer("Already moved.")
        return
    try:
        result = await api.transfer(callback_data.amount, source_id=source["id"], target_id=target["id"])
    except Exception as exc:
        await _release(state, message_id)
        await callback.answer(describe(exc, action="transfer").toast(), show_alert=True)
        return
    if not isinstance(result, Transfer):  # both accounts were given: cannot happen
        await _release(state, message_id)
        await callback.answer(render.stale(), show_alert=True)
        return
    await show(callback, render.transfer_card(result), keyboards.transfer_actions(result.id))
    await callback.answer("Moved")


@router.callback_query(TransferUndoCb.filter())
async def on_transfer_undo(callback: types.CallbackQuery, callback_data: TransferUndoCb, api: BudgetApi) -> None:
    transfer_id = full_id(callback_data.id)
    if transfer_id is None:
        await callback.answer(render.stale(), show_alert=True)
        return
    try:
        undone = await api.undo_transfer(transfer_id)
    except ApiError as exc:
        if exc.gone:
            await show(callback, "↩️ This transfer no longer exists (already undone, or deleted in Budget).")
            await callback.answer()
            return
        await callback.answer(describe(exc, action="undo transfer").toast(), show_alert=True)
        return
    except Exception as exc:
        await callback.answer(describe(exc, action="undo transfer").toast(), show_alert=True)
        return
    await show(callback, render.transfer_undone(undone))
    await callback.answer("Undone")
