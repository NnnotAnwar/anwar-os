"""Other currencies: "12 eur lunch", "€12", "$5" -> an account in that currency, or the default one converted."""

from __future__ import annotations

import pytest

from expenses_bot import categories, render
from expenses_bot.handlers import commands, entries, expense
from expenses_bot.keyboards import EntryCb, NewPickCb, PickCb, short_id
from expenses_bot.money import Entry, format_exact, parse_entry, parse_money

from .tg import button_data, fake_callback, fake_message, last_text, new_state

NB = " "


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("12 eur lunch", Entry(1200, "lunch", "EUR")),
        ("12€ coffee", Entry(1200, "coffee", "EUR")),
        ("€12", Entry(1200, None, "EUR")),
        ("€ 4,50 coffee", Entry(450, "coffee", "EUR")),
        ("12 EUR", Entry(1200, None, "EUR")),
        ("12 euro trip", Entry(1200, "trip", "EUR")),
        ("$5", Entry(500, None, "USD")),
        ("5$ tip", Entry(500, "tip", "USD")),
        ("5 usd", Entry(500, None, "USD")),
        ("20 gbp", Entry(2000, None, "GBP")),
        ("£20", Entry(2000, None, "GBP")),
        ("100 pln", Entry(10000, None, "PLN")),
        ("100 zł", Entry(10000, None, "PLN")),
        ("5000 kzt", Entry(500000, None, "KZT")),
        ("5000₸", Entry(500000, None, "KZT")),
        ("300 rub", Entry(30000, None, "RUB")),
        ("300 руб", Entry(30000, None, "RUB")),
        ("10 chf", Entry(1000, None, "CHF")),
        ("lunch 12 eur", Entry(1200, "lunch", "EUR")),
        ("coffee €4", Entry(400, "coffee", "EUR")),
        # Currency names as said (and typed) in Russian, Czech and English.
        ("100 евро обед", Entry(10000, "обед", "EUR")),
        ("250 korun káva", Entry(25000, "káva", "CZK")),
        ("500 крон", Entry(50000, None, "CZK")),
        ("5 dollars tip", Entry(500, "tip", "USD")),
        ("300 рублей такси", Entry(30000, "такси", "RUB")),
        # Not a currency: a word that only starts like one stays in the note.
        ("12 europe trip", Entry(1200, "europe trip")),
        ("12 eurovision", Entry(1200, "eurovision")),
    ],
)
def test_parse_entry_with_currency(text, expected):
    assert parse_entry(text) == expected


@pytest.mark.parametrize("text", ["€12 usd", "12eurlunch", "€"])
def test_parse_entry_rejects_mixed_currencies(text):
    assert parse_entry(text) is None


def test_parse_money_for_edits():
    assert parse_money("15") == (1500, None)
    assert parse_money(" 15,50 eur ") == (1550, "EUR")
    assert parse_money("€15") == (1500, "EUR")
    assert parse_money("320 kč") == (32000, "CZK")
    assert parse_money("+15") is None
    assert parse_money("15 coffee") is None
    assert parse_money(None) is None


def test_format_exact_keeps_hundredths():
    assert format_exact(1200, "EUR") == f"12.00{NB}EUR"
    assert format_exact(123456, "EUR") == f"1{NB}234.56{NB}EUR"


def test_money_text_shows_both_amounts():
    row = {"amount_minor": 30240, "currency": "CZK", "original": (1200, "EUR")}
    assert render.money_text(row) == f"12.00{NB}EUR ≈ 302{NB}CZK"
    assert render.money_text({"amount_minor": 25000, "currency": "CZK"}) == f"250{NB}CZK"
    assert render.money_text({"amount_minor": 1200, "currency": "EUR", "original": None}) == f"12{NB}EUR"


async def test_without_an_account_in_that_currency_it_is_converted(budget):
    fake = budget.fake
    message = fake_message("12 eur food lunch")
    await expense.quick_entry(message, new_state(), budget.api)
    quick = next(c for c in fake.calls if c["path"].endswith("/expenses/quick"))
    assert quick["body"] == {"text": "12 food lunch", "requireCategory": True, "currency": "EUR"}

    (row,) = fake.expenses()
    assert (row.amount_minor, row.currency, row.note) == (-30240, "CZK", "lunch · 12.00 EUR")
    card = last_text(message.answer)
    assert f"<b>12.00{NB}EUR ≈ 302{NB}CZK</b> · 🍔 Food" in card
    assert "📝 lunch\n" in card  # the original amount isn't repeated in the note
    # Day and month totals stay in CZK.
    assert f"Today 302.40{NB}CZK" in card


async def test_with_an_account_in_that_currency_it_is_saved_there(budget):
    fake = budget.fake
    euro = fake.add_account("Revolut EUR", "EUR")
    message = fake_message("€12 food")
    await expense.quick_entry(message, new_state(), budget.api)
    (row,) = fake.expenses()
    assert (row.amount_minor, row.currency, row.account_id, row.note) == (-1200, "EUR", euro.id, "")
    assert f"<b>12{NB}EUR</b> · 🍔 Food" in last_text(message.answer)


async def test_a_foreign_amount_without_category_gets_a_picker_that_keeps_the_currency(budget):
    fake = budget.fake
    message, state = fake_message("$5 tip"), new_state()
    await expense.quick_entry(message, state, budget.api)
    assert last_text(message.answer) == f"💸 <b>5.00{NB}USD</b> · tip\nPick a category:"
    markup = message.answer.call_args.kwargs["reply_markup"]
    data = button_data(markup)
    assert all(d.startswith("np:") for d in data)  # the currency travels in the button
    food = next(d for d in data if categories.token(fake.category_id("Food")) in d)
    tap = NewPickCb.unpack(food)
    assert (tap.kind, tap.cur, tap.amount, tap.note) == ("e", "USD", 500, True)

    picker_id = int(next(iter((await state.get_data())["drafts"])))
    assert (await state.get_data())["drafts"][str(picker_id)]["c"] == "USD"
    callback = fake_callback(food, message_id=picker_id)
    await expense.process_new_pick(callback, tap, state, budget.api)
    (row,) = fake.expenses()
    assert (row.amount_minor, row.note) == (-11500, "tip · 5.00 USD")
    assert f"5.00{NB}USD ≈ 115{NB}CZK" in callback.message.edit_text.call_args.args[0]


async def test_a_picker_button_alone_still_saves_in_its_currency_after_a_restart(budget):
    fake = budget.fake
    tap = NewPickCb(kind="e", cat=categories.token(fake.category_id("Food")), amount=1000, cur="EUR", note=False)
    callback = fake_callback(tap.pack())
    await expense.process_new_pick(callback, tap, new_state(), budget.api)  # no draft in memory
    (row,) = fake.expenses()
    assert (row.amount_minor, row.note) == (-25200, "10.00 EUR")


async def test_plain_amounts_keep_the_old_picker(budget):
    message = fake_message("250 kč")
    await expense.quick_entry(message, new_state(), budget.api)
    data = button_data(message.answer.call_args.kwargs["reply_markup"])
    assert all(d.startswith("pk:") for d in data)
    PickCb.unpack(data[0])


async def test_amount_edit_keeps_the_currency(budget):
    fake = budget.fake
    await expense.quick_entry(fake_message("12 eur food lunch"), new_state(), budget.api)
    (row,) = fake.expenses()
    state = new_state()
    tap = EntryCb(action="a", id=short_id(row.id), origin="s")
    callback = fake_callback(tap.pack())
    await entries.on_entry(callback, tap, state, budget.api)
    assert "Send the new amount in EUR" in callback.message.edit_text.call_args.args[0]

    reply = fake_message("15")
    await entries.on_new_amount(reply, state, budget.api)
    update = [c for c in fake.calls if c["path"].endswith("/expense/update")][-1]
    assert update["body"] == {"id": row.id, "amountMinor": 1500}
    assert (row.amount_minor, row.note) == (-37800, "lunch · 15.00 EUR")
    assert f"15.00{NB}EUR ≈ 378{NB}CZK" in last_text(reply.answer)

    # A note edit keeps the original amount too.
    tap = EntryCb(action="n", id=short_id(row.id), origin="s")
    await entries.on_entry(fake_callback(tap.pack()), tap, state, budget.api)
    await entries.on_new_note(fake_message("dinner"), state, budget.api)
    assert row.note == "dinner · 15.00 EUR"

    # "320 kč" switches it to a plain CZK amount.
    tap = EntryCb(action="a", id=short_id(row.id), origin="s")
    await entries.on_entry(fake_callback(tap.pack()), tap, state, budget.api)
    reply = fake_message("320 kč")
    await entries.on_new_amount(reply, state, budget.api)
    assert (row.amount_minor, row.note) == (-32000, "dinner")
    assert f"<b>320{NB}CZK</b>" in last_text(reply.answer)


async def test_history_and_csv_keep_the_original(budget):
    fake = budget.fake
    await expense.quick_entry(fake_message("12 eur food lunch"), new_state(), budget.api)
    rows, _ = await budget.api.recent(8)
    assert f"12.00{NB}EUR ≈ 302{NB}CZK" in render.history_page(rows, 0, 1, 1, 0)
    lines = commands.build_csv(rows).decode("utf-8-sig").splitlines()
    assert lines[1].endswith(",302.40,CZK,Food,lunch · 12.00 EUR")
    assert fake.expenses()[0].note == "lunch · 12.00 EUR"


async def test_no_rate_says_so(budget):
    budget.fake.rates_up = False
    message = fake_message("12 eur food")
    await expense.quick_entry(message, new_state(), budget.api)
    assert "no ČNB rate for EUR" in last_text(message.answer)
    assert budget.fake.expenses() == []
