"""Income: "+25000 salary", "+500 refund" and /income -> Budget income, with the usual card."""

from __future__ import annotations

from types import SimpleNamespace

from expenses_bot import categories, profile, render
from expenses_bot.handlers import commands, entries, expense
from expenses_bot.handlers.common import Flow
from expenses_bot.keyboards import EntryCb, NewPickCb, short_id
from expenses_bot.money import Entry, parse_entry
from expenses_bot.periods import today_local

from .tg import button_data, button_texts, fake_callback, fake_message, last_text, new_state

NB = " "


def test_a_plus_means_income():
    assert parse_entry("+25000 salary") == Entry(2500000, "salary", None, True)
    assert parse_entry("+ 500 refund") == Entry(50000, "refund", None, True)
    assert parse_entry("+12 eur refund") == Entry(1200, "refund", "EUR", True)
    assert parse_entry("500 refund").income is False


async def test_plus_salary_is_saved_as_income_with_the_usual_buttons(budget):
    fake = budget.fake
    fake.add(25000, "Food")  # spending this month: not part of the income card
    message = fake_message("+25000 salary")
    await expense.quick_entry(message, new_state(), budget.api)
    quick = [c for c in fake.calls if c["path"].endswith("/expenses/quick")][-1]
    assert quick["body"] == {"text": "25000 salary", "requireCategory": True, "kind": "income"}

    (row,) = [t for t in fake.entries() if t.amount_minor > 0]
    assert (row.amount_minor, fake.income[row.category_id], row.note) == (2500000, "Salary", "")
    card = last_text(message.answer)
    assert card.startswith("💰 <b>Income saved</b>")
    assert f"<b>+25{NB}000{NB}CZK</b> · 🏷 Salary" in card
    assert f"<i>{today_local():%B} income 25{NB}000{NB}CZK</i>" in card and "Today 250" not in card
    assert button_texts(message.answer.call_args.kwargs["reply_markup"]) == [["↩️ Undo", "✏️ Amount"], ["🏷 Category", "📝 Note"]]


async def test_unknown_income_gets_an_income_category_picker(budget):
    fake = budget.fake
    message, state = fake_message("+500 from mum"), new_state()
    await expense.quick_entry(message, state, budget.api)
    assert last_text(message.answer) == f"💰 <b>+500{NB}CZK</b> · from mum\nPick a category:"
    markup = message.answer.call_args.kwargs["reply_markup"]
    texts = [t for row in button_texts(markup) for t in row]
    assert "🏷 Salary" in texts and "🍔 Food" not in texts
    gifts = next(d for d in button_data(markup) if categories.token(fake.category_id("Other income")) in d)
    tap = NewPickCb.unpack(gifts)
    assert (tap.kind, tap.cur) == ("i", "CZK")

    picker_id = int(next(iter((await state.get_data())["drafts"])))
    callback = fake_callback(gifts, message_id=picker_id)
    await expense.process_new_pick(callback, tap, state, budget.api)
    (row,) = fake.entries()
    assert (row.amount_minor, fake.income[row.category_id], row.note) == (50000, "Other income", "from mum")
    assert callback.message.edit_text.call_args.args[0].startswith("💰 <b>Income saved</b>")


async def test_income_command_asks_then_saves(budget):
    message, state = fake_message("/income"), new_state()
    await commands.cmd_income(message, SimpleNamespace(args=None), state, budget.api)
    assert last_text(message.answer) == render.ask_income()
    assert await state.get_state() == Flow.income.state

    reply = fake_message("500 refund")  # no "+" needed after /income
    await expense.process_income(reply, state, budget.api)
    (row,) = budget.fake.entries()
    assert (row.amount_minor, budget.fake.income[row.category_id]) == (50000, "Refunds")
    assert await state.get_state() is None

    now = fake_message("/income 25000 salary")
    await commands.cmd_income(now, SimpleNamespace(args="25000 salary"), new_state(), budget.api)
    assert "Income saved" in last_text(now.answer)


async def test_income_card_edits_and_undo(budget):
    fake = budget.fake
    await expense.quick_entry(fake_message("+25000 salary"), new_state(), budget.api)
    (row,) = fake.entries()
    state = new_state()

    # Category: the picker lists income categories, and the choice is saved.
    tap = EntryCb(action="c", id=short_id(row.id), origin="s")
    callback = fake_callback(tap.pack())
    await entries.on_entry(callback, tap, state, budget.api)
    markup = callback.message.edit_text.call_args.kwargs["reply_markup"]
    texts = [t for r in button_texts(markup) for t in r]
    assert "✓ 🏷 Salary" in texts and "🍔 Food" not in texts
    side = next(d for d in button_data(markup) if d.endswith(categories.token(fake.category_id("Side income"))))
    callback = fake_callback(side)
    await entries.on_entry(callback, EntryCb.unpack(side), state, budget.api)
    callback.answer.assert_awaited_once_with("Category: Side income")
    assert fake.income[row.category_id] == "Side income"

    # Amount stays income.
    tap = EntryCb(action="a", id=short_id(row.id), origin="s")
    await entries.on_entry(fake_callback(tap.pack()), tap, state, budget.api)
    reply = fake_message("26000")
    await entries.on_new_amount(reply, state, budget.api)
    assert row.amount_minor == 2600000
    assert f"+26{NB}000{NB}CZK" in last_text(reply.answer)

    # Undo removes it.
    tap = EntryCb(action="u", id=short_id(row.id), origin="s")
    callback = fake_callback(tap.pack())
    await entries.on_entry(callback, tap, state, budget.api)
    assert f"<s>+26{NB}000{NB}CZK · Side income</s>" in callback.message.edit_text.call_args.args[0]
    assert fake.entries() == []


async def test_summaries_stay_spending_only(budget):
    fake = budget.fake
    fake.add(25000, "Food")
    await expense.quick_entry(fake_message("+25000 salary"), new_state(), budget.api)
    message = fake_message("/today")
    await commands.cmd_today(message, new_state(), budget.api)
    text = last_text(message.answer)
    assert f"250{NB}CZK" in text and "25" + NB + "000" not in text and "Salary" not in text


def test_command_list_has_income_and_transfer():
    names = [c.command for c in profile.COMMANDS]
    assert names[:3] == ["add", "income", "transfer"]
    assert "+25000 salary" in render.help_text() and "/transfer 2000 savings" in render.help_text()
