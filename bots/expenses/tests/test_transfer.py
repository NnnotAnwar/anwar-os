"""/transfer: money between own accounts through Budget's transfer, with a picker and ↩️ Undo."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from expenses_bot import categories
from expenses_bot.handlers import transfer
from expenses_bot.handlers.common import Flow
from expenses_bot.handlers.transfer import TransferRequest, parse_transfer
from expenses_bot.keyboards import TransferCb, TransferUndoCb

from .tg import button_data, button_texts, fake_callback, fake_message, last_text, new_state

NB = " "


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("2000 savings", TransferRequest(200000, None, None, "savings")),
        ("2000 cash → savings", TransferRequest(200000, None, "cash", "savings")),
        ("2000 cash -> savings", TransferRequest(200000, None, "cash", "savings")),
        ("2000 cash > savings", TransferRequest(200000, None, "cash", "savings")),
        ("2000 from cash to savings", TransferRequest(200000, None, "cash", "savings")),
        ("2000 to savings", TransferRequest(200000, None, None, "savings")),
        ("2000 kč savings", TransferRequest(200000, "CZK", None, "savings")),
        ("2000", TransferRequest(200000, None, None, None)),
    ],
)
def test_parse_transfer(text, expected):
    assert parse_transfer(text) == expected


def test_parse_transfer_needs_an_amount():
    assert parse_transfer("savings") is None
    assert parse_transfer(None) is None


async def test_transfer_to_a_named_account_with_undo(budget):
    fake = budget.fake
    savings = fake.add_account("Savings", kind="savings")
    message = fake_message("/transfer 2000 savings")
    await transfer.cmd_transfer(message, SimpleNamespace(args="2000 savings"), new_state(), budget.api)
    sent = [c for c in fake.calls if c["path"].endswith("/transfer")][-1]
    assert sent["body"] == {"amountMinor": 200000, "to": "savings"}

    card = last_text(message.answer)
    assert card.startswith("🔁 <b>Transferred</b>")
    assert f"<b>2{NB}000{NB}CZK</b> · Main account → Savings" in card
    assert f"Main account -2{NB}000{NB}CZK · Savings 2{NB}000{NB}CZK" in card
    assert fake.balance(savings.id) == 200000
    # Not spending: nothing in the expense lists or totals.
    assert fake.expenses() == [] and fake.totals()["day"] == {}

    markup = message.answer.call_args.kwargs["reply_markup"]
    assert button_texts(markup) == [["↩️ Undo"]]
    undo = TransferUndoCb.unpack(button_data(markup)[0])
    callback = fake_callback(undo.pack())
    await transfer.on_transfer_undo(callback, undo, budget.api)
    assert "Transfer undone" in callback.message.edit_text.call_args.args[0]
    assert fake.balance(savings.id) == 0 and fake.txns == []

    # Undo again (or after deleting it in Budget): says so instead of failing.
    callback = fake_callback(undo.pack())
    await transfer.on_transfer_undo(callback, undo, budget.api)
    assert "no longer exists" in callback.message.edit_text.call_args.args[0]
    callback.answer.assert_awaited_once()


async def test_both_accounts_named(budget):
    fake = budget.fake
    cash = fake.add_account("Cash", kind="cash")
    savings = fake.add_account("Savings", kind="savings")
    message = fake_message("/transfer 500 cash → savings")
    await transfer.cmd_transfer(message, SimpleNamespace(args="500 cash → savings"), new_state(), budget.api)
    assert "Cash → Savings" in last_text(message.answer)
    assert (fake.balance(cash.id), fake.balance(savings.id)) == (-50000, 50000)


async def test_no_target_shows_a_picker_that_works_without_memory(budget):
    fake = budget.fake
    savings = fake.add_account("Savings", kind="savings")
    fake.add_account("Euro", "EUR")  # another currency: not offered
    message = fake_message("/transfer 2000 crypto")
    await transfer.cmd_transfer(message, SimpleNamespace(args="2000 crypto"), new_state(), budget.api)
    assert last_text(message.answer) == f"🔁 <b>2{NB}000{NB}CZK</b> from Main account\nNo account matches “crypto”.\nMove it to:"
    markup = message.answer.call_args.kwargs["reply_markup"]
    assert button_texts(markup) == [["Savings"], ["✖ Cancel"]]

    tap = TransferCb.unpack(button_data(markup)[0])
    assert tap == TransferCb(to=categories.token(savings.id), frm=categories.token(fake.account_id), amount=200000)
    state = new_state()
    callback = fake_callback(tap.pack(), message_id=900)
    await transfer.on_transfer_pick(callback, tap, state, budget.api)
    assert "Main account → Savings" in callback.message.edit_text.call_args.args[0]
    callback.answer.assert_awaited_once_with("Moved")
    assert fake.balance(savings.id) == 200000

    # A double tap doesn't move the money twice.
    again = fake_callback(tap.pack(), message_id=900)
    await transfer.on_transfer_pick(again, tap, state, budget.api)
    again.answer.assert_awaited_once_with("Already moved.")
    assert fake.balance(savings.id) == 200000

    cancel = TransferCb.unpack(button_data(markup)[-1])
    callback = fake_callback(cancel.pack())
    await transfer.on_transfer_pick(callback, cancel, new_state(), budget.api)
    assert "Nothing was moved" in callback.message.edit_text.call_args.args[0]


async def test_bare_transfer_asks_first(budget):
    fake = budget.fake
    fake.add_account("Savings", kind="savings")
    message, state = fake_message("/transfer"), new_state()
    await transfer.cmd_transfer(message, SimpleNamespace(args=None), state, budget.api)
    assert await state.get_state() == Flow.transfer.state
    bad = fake_message("savings please")
    await transfer.process_transfer(bad, state, budget.api)
    assert "doesn't look like a transfer" in last_text(bad.answer)
    assert await state.get_state() == Flow.transfer.state
    reply = fake_message("300 savings")
    await transfer.process_transfer(reply, state, budget.api)
    assert "Transferred" in last_text(reply.answer)
    assert await state.get_state() is None


async def test_transfer_problems_are_explained(budget):
    fake = budget.fake
    message = fake_message("/transfer 100 savings")
    await transfer.cmd_transfer(message, SimpleNamespace(args="100 savings"), new_state(), budget.api)
    assert "Add a second account in CZK" in last_text(message.answer)

    fake.add_account("Savings", kind="savings")
    message = fake_message("/transfer 100 nowhere → savings")
    await transfer.cmd_transfer(message, SimpleNamespace(args="100 nowhere → savings"), new_state(), budget.api)
    assert "No account matches “nowhere”" in last_text(message.answer)

    message = fake_message("/transfer 100 eur savings")
    await transfer.cmd_transfer(message, SimpleNamespace(args="100 eur savings"), new_state(), budget.api)
    assert "Main account is in CZK" in last_text(message.answer)

    stale = TransferCb(to="00000000", frm="00000000", amount=100)
    callback = fake_callback(stale.pack())
    await transfer.on_transfer_pick(callback, stale, new_state(), budget.api)
    assert "expired" in callback.answer.call_args.args[0]

    bad = TransferUndoCb(id="123")
    callback = fake_callback(bad.pack())
    await transfer.on_transfer_undo(callback, bad, budget.api)
    assert "expired" in callback.answer.call_args.args[0]
    assert fake.txns == []
