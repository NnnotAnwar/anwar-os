"""Logging a new expense: "250 coffee" -> (category picker) -> saved card. Income likewise: "+25000 salary".

The amount is read here (so a typo gets a hint at once); Budget's quick-add parser then
finds the category ("250 food lunch"), a date word ("250 food yesterday") or the
category this note was filed under before, and saves the expense. When nothing points
to a category, the bot shows its picker and saves on the tap.

A currency after or before the amount ("12 eur lunch", "€12", "$5") goes along: Budget
saves it in an account in that currency, or converts it into the default account at
the ČNB rate (the card then shows "12.00 EUR ≈ 302 CZK"). A leading "+" (or /income)
makes it income, matched among Budget's income categories.
"""

from __future__ import annotations

import logging
from datetime import date

from aiogram import F, Router, types
from aiogram.filters import StateFilter
from aiogram.fsm.context import FSMContext

from .. import categories, keyboards, render
from ..api import BudgetApi, Category, Draft
from ..errors import describe
from ..keyboards import NewPickCb, PickCb
from ..money import NBSP, Entry, format_number, parse_entry
from ..ui import show
from .common import (
    Flow,
    card_text,
    category_candidates,
    end_flow,
    offer_warranty,
    picker_names,
    put_draft,
    restore_draft,
    take_draft,
)

log = logging.getLogger(__name__)
router = Router(name="expense")


def budget_text(entry: Entry) -> str:
    """The entry as one line for Budget's parser: amount first, decimal point, no currency word or sign."""
    amount = format_number(entry.amount_minor).replace(NBSP, "")
    return f"{amount} {entry.text}" if entry.text else amount


async def handle_entry(message: types.Message, state: FSMContext, api: BudgetApi, entry: Entry, kind: str = "expense") -> None:
    await end_flow(state)
    action = "save income" if kind == "income" else "save expense"
    try:
        result = await api.quick(budget_text(entry), currency=entry.currency, kind=kind)
    except Exception as exc:
        await message.answer(describe(exc, action=action).html())
        return
    if not isinstance(result, Draft):
        await message.answer(
            card_text(result.expense, "s", totals=result.totals, limit=result.limit),
            reply_markup=keyboards.expense_actions(result.expense["id"]),
        )
        return
    await show_picker(message, state, api, result.amount_minor, result.note, result.currency, result.occurred_on, kind=result.kind)


async def show_picker(
    message: types.Message,
    state: FSMContext,
    api: BudgetApi,
    amount_minor: int,
    note: str | None,
    currency: str,
    occurred_on: date,
    *,
    kind: str = "expense",
    suggested: Category | None = None,
    source: str | None = None,
) -> types.Message | None:
    """The category picker for an entry not saved yet; saving happens on the tap (_pick). Returns the picker.

    Also the second half of a receipt photo (handlers/receipt.py): `suggested` is the
    category Claude picked (its button comes first, ticked), `source` a line above.
    """
    try:
        names = await picker_names(api, kind)
        default_currency = await api.currency()
    except Exception as exc:
        await message.answer(describe(exc, action="load categories").html())
        return None
    if suggested is not None:
        names = [suggested, *(c for c in names if c.id != suggested.id)]
    plain = kind == "expense" and currency == default_currency
    if plain:
        # The picker the bot always had (its buttons in older chats keep working).
        markup = keyboards.category_picker(names, amount_minor, note is not None, suggested=suggested is not None)
    else:
        markup = keyboards.new_picker(names, amount_minor, note is not None, kind=kind, currency=currency, suggested=suggested is not None)
    text = render.picker(
        amount_minor,
        note,
        currency,
        occurred_on,
        kind=kind,
        exact=currency != default_currency,
        suggested=suggested.name if suggested is not None else None,
    )
    sent = await message.answer(f"{source}\n{text}" if source else text, reply_markup=markup)
    await put_draft(state, sent.message_id, amount_minor, note, occurred_on.isoformat(), None if plain else currency, kind)
    return sent


@router.message(StateFilter(Flow.amount))
async def process_amount(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    """The message after /add. Anything that is not an amount gets a specific hint."""
    entry = parse_entry(message.text)
    if entry is None:
        await message.answer(render.invalid_amount())
        return
    await handle_entry(message, state, api, entry, "income" if entry.income else "expense")


@router.message(StateFilter(Flow.income))
async def process_income(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    """The message after /income: money in, with or without the "+"."""
    entry = parse_entry(message.text)
    if entry is None:
        await message.answer(render.invalid_amount())
        return
    await handle_entry(message, state, api, entry, "income")


@router.message(StateFilter(None), F.text, ~F.text.startswith("/"))
async def quick_entry(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    entry = parse_entry(message.text)
    if entry is None:
        await message.answer(render.unknown_text())
        return
    await handle_entry(message, state, api, entry, "income" if entry.income else "expense")


@router.callback_query(PickCb.filter())
async def process_category(callback: types.CallbackQuery, callback_data: PickCb, state: FSMContext, api: BudgetApi) -> None:
    await _pick(callback, state, api, cat=callback_data.cat, amount=callback_data.amount, has_note=callback_data.note)


@router.callback_query(NewPickCb.filter())
async def process_new_pick(callback: types.CallbackQuery, callback_data: NewPickCb, state: FSMContext, api: BudgetApi) -> None:
    await _pick(
        callback,
        state,
        api,
        cat=callback_data.cat,
        amount=callback_data.amount,
        has_note=callback_data.note,
        kind="income" if callback_data.kind == "i" else "expense",
        currency=callback_data.cur or None,
    )


async def _pick(
    callback: types.CallbackQuery,
    state: FSMContext,
    api: BudgetApi,
    *,
    cat: str,
    amount: int,
    has_note: bool,
    kind: str = "expense",
    currency: str | None = None,
) -> None:
    message = callback.message
    message_id = message.message_id if message is not None else 0

    if cat == "x":
        await take_draft(state, message_id)
        await show(callback, "Cancelled. Send an amount whenever you're ready.")
        await callback.answer()
        return

    draft, used = await take_draft(state, message_id)
    if used:
        await callback.answer("Already saved.")
        return
    if draft is not None:
        amount_minor, note, day = draft["a"], draft["n"], draft.get("d")
        currency, kind = draft.get("c") or currency, draft.get("k") or kind
    elif not has_note and amount > 0:
        # No note to lose: the button itself carries the amount (and currency, kind), e.g. after a restart.
        amount_minor, note, day = amount, None, None
    else:
        await restore_draft(state, message_id, None)
        await callback.answer("This entry expired (the bot restarted). Please send it again.", show_alert=True)
        return

    action = "save income" if kind == "income" else "save expense"
    try:
        category = categories.resolve(cat, await category_candidates(api, kind))
        if category is None:
            await restore_draft(state, message_id, draft)
            await callback.answer(render.stale(), show_alert=True)
            return
        saved = await api.create(amount_minor, category.id, note, date.fromisoformat(day) if day else None, currency=currency, kind=kind)
    except Exception as exc:
        # Put the draft back so the owner can simply tap the category again.
        await restore_draft(state, message_id, draft or {"a": amount_minor, "n": note, "d": day, "c": currency, "k": kind})
        await callback.answer(describe(exc, action=action).toast(), show_alert=True)
        return

    # Saved from a receipt photo: the card offers 🛡 Add warranty (handlers/receipt.py).
    warranty = kind == "expense" and await offer_warranty(state, message_id, saved.expense["id"])
    await show(
        callback,
        card_text(saved.expense, "s", totals=saved.totals, limit=saved.limit),
        keyboards.expense_actions(saved.expense["id"], warranty=warranty),
    )
    await callback.answer("Saved")
