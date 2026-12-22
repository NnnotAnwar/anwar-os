"""Receipt photo -> the usual category picker -> one tap saves, against the fake Budget API plus a fake POST receipt.

The web app's side (Claude reading the photo) is replaced by a canned answer: what the bot
must get right is the flow: download into memory, one signed call, the same picker a typed
"250 coffee" gets (suggested category first), saving like a typed entry (other currencies,
the receipt's date), the caption winning, and the failure messages.
"""

from __future__ import annotations

import base64
import io
import uuid
from datetime import timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from expenses_bot import categories
from expenses_bot.api import BudgetApi
from expenses_bot.handlers import expense, receipt
from expenses_bot.keyboards import NewPickCb, PickCb, WarrantyCb, expense_actions
from expenses_bot.periods import today_local

from .fake_budget import SECRET, FakeBudget, Refused
from .tg import button_data, button_texts, fake_bot, fake_callback, fake_message, last_text, new_state

NB = "\u00a0"
PHOTO = b"\xff\xd8\xff\xe0" + b"jpeg-bytes" * 10


class ReceiptBudget(FakeBudget):
    """FakeBudget + POST /receipt answering with `reply` (or an error via `fail`)."""

    reply: dict[str, Any] | None = None

    def route(self, method: str, path: str, query: dict[str, str], body: Any) -> Any:
        if (method, path) == ("POST", "/receipt"):
            if base64.b64decode(body["image"]) != PHOTO:
                raise Refused(422, "bad_image", "Send a JPEG, PNG, WebP or GIF photo.")
            return self.reply
        return super().route(method, path, query, body)


def draft(fake: FakeBudget, **over: Any) -> dict[str, Any]:
    base = {
        "amountMinor": 31250,
        "currency": "CZK",
        "merchant": "Albert",
        "summary": "groceries",
        "note": "Albert",
        "occurredOn": today_local().isoformat(),
        "dateAssumed": False,
        "categoryId": fake.category_id("Food"),
        "categoryName": "Food",
        # The web app also says which account it would pick; the bot leaves that to POST expenses.
        "accountId": fake.account_id,
        "accountName": "Main account",
        "accountCurrency": "CZK",
        "currencyMismatch": False,
    }
    return {"status": "ok", "draft": {**base, **over}}


@pytest.fixture
async def rb():
    fake = ReceiptBudget()
    server = await fake.start()
    api = BudgetApi(str(server.make_url("")).rstrip("/"), SECRET)
    try:
        yield SimpleNamespace(fake=fake, api=api)
    finally:
        await api.close()
        await server.close()


def _download(file_id: str, destination: io.BytesIO) -> None:
    destination.write(PHOTO)


def photo_message(caption: str | None = None, **kwargs: Any):
    bot = fake_bot()
    bot.download = AsyncMock(side_effect=_download)
    bot.send_chat_action = AsyncMock()
    message = fake_message(None, bot=bot)
    message.caption = caption
    message.photo = [
        SimpleNamespace(file_id="small", file_size=900, width=90, height=120),
        SimpleNamespace(file_id="large", file_size=190_000, width=960, height=1280),
        SimpleNamespace(file_id="huge", file_size=900_000, width=1920, height=2560),
    ]
    message.document = None
    for key, value in kwargs.items():
        setattr(message, key, value)
    return message


async def send_photo(rb, state, caption: str | None = None, **kwargs: Any):
    message = photo_message(caption, **kwargs)
    await receipt.on_photo(message, state, rb.api)
    return message


def receipt_calls(fake: FakeBudget) -> list[dict[str, Any]]:
    return [c for c in fake.calls if c["path"].endswith("/receipt")]


async def picker_id(state) -> int:
    return int(next(iter((await state.get_data())["drafts"])))


async def test_photo_to_the_usual_picker_then_one_tap_saves(rb):
    rb.fake.reply = draft(rb.fake)
    state = new_state()
    message = await send_photo(rb, state)

    # typing… while it reads; the size up to 1600 px downloaded, sent once (base64, signed).
    message.bot.send_chat_action.assert_awaited()
    assert message.bot.send_chat_action.call_args.kwargs["action"] == "typing"
    assert message.bot.download.await_args.args[0] == "large"
    (call,) = receipt_calls(rb.fake)
    assert base64.b64decode(call["body"]["image"]) == PHOTO
    assert rb.fake.expenses() == []  # nothing saved yet

    # One message: the picker a typed "312.50 Albert" gets, Claude's category first and ticked.
    message.answer.assert_awaited_once()
    text = last_text(message.answer)
    assert text == (
        f"🧾 Read from the receipt\n💸 <b>312.50{NB}CZK</b> · Albert\nLooks like 🍔 Food: tap ✓ to save, or pick another:"
    )
    markup = message.answer.call_args.kwargs["reply_markup"]
    rows = button_texts(markup)
    assert rows[0] == ["✓ 🍔 Food"]
    assert rows[-1] == ["✖ Cancel"]
    assert sum(r.count("🍔 Food") + r.count("✓ 🍔 Food") for r in rows) == 1  # not twice
    data = button_data(markup)
    assert all(d.startswith("pk:") for d in data)  # the plain picker: old buttons keep working

    # One tap on ✓ saves it like a typed entry.
    tap = PickCb.unpack(data[0])
    cb = fake_callback(data[0], message_id=await picker_id(state))
    await expense.process_category(cb, tap, state, rb.api)
    (row,) = rb.fake.expenses()
    assert (row.amount_minor, rb.fake.categories[row.category_id], row.note, row.occurred_on) == (-31250, "Food", "Albert", today_local())
    assert "✅ <b>Saved</b>" in cb.message.edit_text.call_args.args[0]
    cb.answer.assert_awaited_once_with("Saved")

    # A second tap on the same picker does not save twice.
    again = fake_callback(data[0], message_id=cb.message.message_id)
    await expense.process_category(again, tap, state, rb.api)
    assert len(rb.fake.expenses()) == 1
    again.answer.assert_awaited_once_with("Already saved.")


async def test_another_category_and_the_receipts_date(rb):
    yesterday = today_local() - timedelta(days=1)
    rb.fake.reply = draft(rb.fake, categoryId=None, categoryName=None, occurredOn=yesterday.isoformat())
    state = new_state()
    message = await send_photo(rb, state)
    text = last_text(message.answer)
    assert f"💸 <b>312.50{NB}CZK</b> · Albert · Yesterday\nPick a category:" in text
    markup = message.answer.call_args.kwargs["reply_markup"]
    assert not any(t.startswith("✓") for row in button_texts(markup) for t in row)

    fun = next(d for d in button_data(markup) if categories.token(rb.fake.category_id("Fun")) in d)
    cb = fake_callback(fun, message_id=await picker_id(state))
    await expense.process_category(cb, PickCb.unpack(fun), state, rb.api)
    (row,) = rb.fake.expenses()
    assert (rb.fake.categories[row.category_id], row.occurred_on) == ("Fun", yesterday)
    save = [c for c in rb.fake.calls if c["path"].endswith("/expenses")][-1]
    assert save["body"]["occurredOn"] == yesterday.isoformat()


async def test_no_date_on_the_receipt_says_so(rb):
    rb.fake.reply = draft(rb.fake, dateAssumed=True)
    message = await send_photo(rb, new_state())
    assert last_text(message.answer).startswith("🧾 Read from the receipt (no date on it, so today)\n")


async def test_a_receipt_in_another_currency_is_converted_like_a_typed_one(rb):
    rb.fake.reply = draft(rb.fake, amountMinor=1200, currency="EUR", merchant="Café", note="Café", currencyMismatch=True)
    state = new_state()
    message = await send_photo(rb, state)
    assert f"💸 <b>12.00{NB}EUR</b> · Café" in last_text(message.answer)
    data = button_data(message.answer.call_args.kwargs["reply_markup"])
    assert all(d.startswith("np:") for d in data)  # the currency travels in the button
    tap = NewPickCb.unpack(data[0])
    assert (tap.cur, tap.amount, tap.kind) == ("EUR", 1200, "e")

    cb = fake_callback(data[0], message_id=await picker_id(state))
    await expense.process_new_pick(cb, tap, state, rb.api)
    (row,) = rb.fake.expenses()
    assert (row.amount_minor, row.currency, row.note) == (-30240, "CZK", "Café · 12.00 EUR")
    assert f"12.00{NB}EUR ≈ 302{NB}CZK" in cb.message.edit_text.call_args.args[0]


async def test_a_receipt_in_another_currency_goes_to_an_account_in_it(rb):
    euro = rb.fake.add_account("Revolut EUR", "EUR")
    rb.fake.reply = draft(rb.fake, amountMinor=420, currency="EUR", merchant="Café", note="Café")
    state = new_state()
    message = await send_photo(rb, state)
    data = button_data(message.answer.call_args.kwargs["reply_markup"])
    cb = fake_callback(data[0], message_id=await picker_id(state))
    await expense.process_new_pick(cb, NewPickCb.unpack(data[0]), state, rb.api)
    (row,) = rb.fake.expenses()
    assert (row.amount_minor, row.currency, row.account_id, row.note) == (-420, "EUR", euro.id, "Café")


async def test_a_caption_that_is_an_entry_wins_without_ai(rb):
    state = new_state()
    message = await send_photo(rb, state, caption="250 food lunch")
    assert receipt_calls(rb.fake) == []
    message.bot.download.assert_not_awaited()
    (row,) = rb.fake.expenses()
    assert (row.amount_minor, rb.fake.categories[row.category_id], row.note) == (-25000, "Food", "lunch")
    assert "✅ <b>Saved</b>" in last_text(message.answer)

    # Without a clear category it is the typed picker, still no AI.
    message = await send_photo(rb, state, caption="12 eur")
    assert receipt_calls(rb.fake) == []
    assert last_text(message.answer) == f"💸 <b>12.00{NB}EUR</b>\nPick a category:"


async def test_a_caption_word_names_the_category_or_becomes_the_note(rb):
    rb.fake.reply = draft(rb.fake)
    message = await send_photo(rb, new_state(), caption="fun")
    text = last_text(message.answer)
    assert "· Albert\nLooks like 🎉 Fun:" in text
    assert button_texts(message.answer.call_args.kwargs["reply_markup"])[0] == ["✓ 🎉 Fun"]

    message = await send_photo(rb, new_state(), caption="  team   lunch ")
    text = last_text(message.answer)
    assert f"💸 <b>312.50{NB}CZK</b> · team lunch\nLooks like 🍔 Food:" in text
    assert len(receipt_calls(rb.fake)) == 2


async def test_not_a_receipt_or_no_total_asks_to_type_it(rb):
    state = new_state()
    rb.fake.reply = {"status": "not_receipt", "message": "That doesn't look like a receipt."}
    message = await send_photo(rb, state)
    assert last_text(message.answer) == "🤔 That doesn't look like a receipt.\nType the amount instead, e.g. <code>250 food</code>."
    assert "drafts" not in await state.get_data()

    rb.fake.reply = {"status": "no_total", "message": "I couldn't find the total on that receipt."}
    message = await send_photo(rb, state)
    assert "couldn't find the total" in last_text(message.answer)
    assert "Type the amount instead" in last_text(message.answer)
    assert rb.fake.expenses() == []


async def test_ai_off_and_ai_failures_are_explained(rb, caplog):
    state = new_state()
    rb.fake.fail["/receipt"] = (503, {"error": "ai_disabled", "message": "Receipt reading is off: add ANTHROPIC_API_KEY on the server."})
    message = await send_photo(rb, state)
    text = last_text(message.answer)
    assert "Receipt reading is off" in text and "ANTHROPIC_API_KEY" in text and "Type the amount" in text

    rb.fake.fail["/receipt"] = (422, {"error": "unreadable", "message": "I couldn't read that receipt. Try a sharper photo."})
    message = await send_photo(rb, state)
    assert "Try a sharper photo" in last_text(message.answer)

    caplog.clear()
    rb.fake.fail["/receipt"] = (502, {"error": "ai_failed", "message": "Claude is having trouble right now. Try again in a bit."})
    message = await send_photo(rb, state)
    assert last_text(message.answer) == (
        "<b>😕 Couldn't read the receipt</b>\nClaude is having trouble right now. Try again in a bit.\n"
        "Type the amount instead, e.g. <code>250 food</code>."
    )
    assert any("Claude failed" in r.getMessage() for r in caplog.records)
    # The photo never reaches the log.
    encoded = base64.b64encode(PHOTO).decode()
    assert not any(encoded in r.getMessage() or encoded in str(r.__dict__) for r in caplog.records)
    assert rb.fake.expenses() == []


async def test_unreachable_web_app(rb):
    await rb.api.close()
    broken = BudgetApi("http://127.0.0.1:9", SECRET)
    try:
        message = photo_message()
        await receipt.on_photo(message, new_state(), broken)
    finally:
        await broken.close()
    assert "anwar.os isn't answering" in last_text(message.answer)


async def test_large_and_wrong_files(rb):
    state = new_state()
    big = photo_message(photo=None, document=SimpleNamespace(file_id="doc", file_size=4_000_000, mime_type="image/png"))
    await receipt.on_photo(big, state, rb.api)
    assert "over 3 MB" in last_text(big.answer)
    big.bot.download.assert_not_awaited()

    heic = photo_message(photo=None, document=SimpleNamespace(file_id="doc", file_size=90_000, mime_type="image/heic"))
    await receipt.on_photo(heic, state, rb.api)
    assert "JPEG, PNG, WebP or GIF" in last_text(heic.answer)

    rb.fake.reply = draft(rb.fake)
    doc = photo_message(photo=None, document=SimpleNamespace(file_id="doc", file_size=90_000, mime_type="image/jpeg"))
    await receipt.on_photo(doc, state, rb.api)
    assert doc.bot.download.await_args.args[0] == "doc"
    assert "Read from the receipt" in last_text(doc.answer)


def test_picture_prefers_a_size_claude_needs():
    message = photo_message()
    assert receipt.picture(message) == ("large",)
    message.photo = [SimpleNamespace(file_id="only", file_size=2_000_000, width=2560, height=1920)]
    assert receipt.picture(message) == ("only",)
    message.photo = [SimpleNamespace(file_id="too-big", file_size=3_500_000, width=2560, height=1920)]
    assert "over 3 MB" in receipt.picture(message)


async def test_photos_reach_the_receipt_router(rb):
    """Through the real dispatcher: a photo goes to the receipt flow, not "I didn't catch an amount"."""
    from datetime import UTC, datetime

    from aiogram import Bot
    from aiogram.methods import SendChatAction, SendMessage
    from aiogram.types import Message, PhotoSize, Update

    from .test_routing import CHAT, USER, RecordingSession
    from .tg import fresh_dispatcher

    rb.fake.reply = draft(rb.fake)
    dp = fresh_dispatcher(rb.api, owner_id=USER.id)
    session = RecordingSession()
    bot = Bot(token="42:TEST", session=session)
    bot.download = AsyncMock(side_effect=_download)  # type: ignore[method-assign]
    photo = PhotoSize(file_id="p", file_unique_id="u", width=800, height=1200, file_size=50_000)
    update = Update(update_id=1, message=Message(message_id=1, date=datetime.now(UTC), chat=CHAT, from_user=USER, photo=[photo]))
    await dp.feed_update(bot, update)
    texts = [m.text for m in session.calls if isinstance(m, SendMessage)]
    assert any(isinstance(m, SendChatAction) for m in session.calls)
    assert any("Read from the receipt" in t for t in texts)
    assert not any("didn't catch an amount" in t for t in texts)
    assert bot.download.await_args.args[0] == "p"


# --- 🛡 Add warranty ---------------------------------------------------------------------------


class WarrantyBudget(ReceiptBudget):
    """ReceiptBudget + POST /warranty, answering like the web app (a second call finds the same purchase)."""

    def __init__(self) -> None:
        super().__init__()
        self.warranties: dict[str, dict[str, Any]] = {}

    def route(self, method: str, path: str, query: dict[str, str], body: Any) -> Any:
        if (method, path) == ("POST", "/warranty"):
            self.require(body["transactionId"])  # 404 gone once the expense is deleted
            known = self.warranties.get(body["transactionId"])
            if known is not None:
                return {**known, "created": False, "photoSaved": False}
            saved = "image" in body and base64.b64decode(body["image"]) == PHOTO
            added = {
                "id": "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
                "name": (body.get("name") or "Purchase").capitalize(),
                "created": True,
                "endsOn": "2028-12-22",
                "endsLabel": "22 Dec 2028",
                "months": 24,
                "photoSaved": saved,
                "photoError": None,
                "url": "https://os.example/app/warranties/dddddddd-dddd-4ddd-8ddd-dddddddddddd",
            }
            self.warranties[body["transactionId"]] = added
            return added
        return super().route(method, path, query, body)


@pytest.fixture
async def wb():
    fake = WarrantyBudget()
    server = await fake.start()
    api = BudgetApi(str(server.make_url("")).rstrip("/"), SECRET)
    try:
        yield SimpleNamespace(fake=fake, api=api)
    finally:
        await api.close()
        await server.close()


def warranty_calls(fake: FakeBudget) -> list[dict[str, Any]]:
    return [c for c in fake.calls if c["path"].endswith("/warranty")]


async def save_from_receipt(wb, state, **over: Any):
    """Photo -> picker -> ✓: the saved card's callback (its message is the card)."""
    wb.fake.reply = draft(wb.fake, **over)
    message = await send_photo(wb, state)
    data = button_data(message.answer.call_args.kwargs["reply_markup"])[0]
    cb = fake_callback(data, message_id=await picker_id(state))
    if data.startswith("pk:"):
        await expense.process_category(cb, PickCb.unpack(data), state, wb.api)
    else:
        await expense.process_new_pick(cb, NewPickCb.unpack(data), state, wb.api)
    return cb


def tap_warranty(card_cb, *, bot=None):
    data = button_data(card_cb.message.edit_text.call_args.kwargs["reply_markup"])[-1]
    tap = fake_callback(data, message_id=card_cb.message.message_id, bot=bot)
    tap.message.edit_reply_markup = AsyncMock()
    return tap, WarrantyCb.unpack(data)


def downloading_bot(**kwargs: Any):
    bot = fake_bot()
    bot.download = AsyncMock(**(kwargs or {"side_effect": _download}))
    return bot


async def test_a_saved_receipt_offers_a_warranty_and_one_tap_adds_it_with_the_photo(wb):
    state = new_state()
    card = await save_from_receipt(wb, state)
    assert button_texts(card.message.edit_text.call_args.kwargs["reply_markup"])[-1] == ["🛡 Add warranty"]
    (row,) = wb.fake.expenses()

    bot = downloading_bot()
    tap, cb_data = tap_warranty(card, bot=bot)
    await receipt.on_add_warranty(tap, cb_data, state, wb.api)

    # The photo comes from Telegram again (the size that was read), and goes once with what the receipt said.
    assert bot.download.await_args.args[0] == "large"
    (call,) = warranty_calls(wb.fake)
    body = call["body"]
    assert (body["transactionId"], body["name"], body["shop"], body["price"]) == (row.id, "groceries", "Albert", {"minor": 31250, "currency": "CZK"})
    assert base64.b64decode(body["image"]) == PHOTO
    # The button becomes a link to the purchase; the toast says until when.
    rows = button_texts(tap.message.edit_reply_markup.call_args.kwargs["reply_markup"])
    assert rows[-1] == ["🛡 Warranty ↗"]
    assert ["↩️ Undo", "✏️ Amount"] in rows
    tap.answer.assert_awaited_once_with("🛡 Covered until 22 Dec 2028 · receipt kept in Files", show_alert=False)

    # A second tap finds the same purchase.
    again, _ = tap_warranty(card, bot=bot)
    await receipt.on_add_warranty(again, cb_data, state, wb.api)
    assert len(wb.fake.warranties) == 1
    assert again.answer.call_args.args[0].startswith("🛡 Already in Warranties")


async def test_a_receipt_in_another_currency_keeps_its_own_price(wb):
    state = new_state()
    card = await save_from_receipt(wb, state, amountMinor=1200, currency="EUR", summary="kettle", merchant="Datart")
    tap, cb_data = tap_warranty(card, bot=downloading_bot())
    await receipt.on_add_warranty(tap, cb_data, state, wb.api)
    (call,) = warranty_calls(wb.fake)
    assert (call["body"]["name"], call["body"]["shop"], call["body"]["price"]) == ("kettle", "Datart", {"minor": 1200, "currency": "EUR"})


async def test_typed_expenses_get_no_warranty_button(wb):
    state = new_state()
    message = fake_message("250 coffee")
    await expense.quick_entry(message, state, wb.api)
    data = button_data(message.answer.call_args.kwargs["reply_markup"])[0]
    cb = fake_callback(data, message_id=await picker_id(state))
    await expense.process_category(cb, PickCb.unpack(data), state, wb.api)
    assert "🛡 Add warranty" not in sum(button_texts(cb.message.edit_text.call_args.kwargs["reply_markup"]), [])


async def test_after_a_restart_it_is_added_without_the_photo(wb):
    card = await save_from_receipt(wb, new_state())
    tap, cb_data = tap_warranty(card, bot=downloading_bot())
    await receipt.on_add_warranty(tap, cb_data, new_state(), wb.api)  # a fresh memory: the bot restarted
    (call,) = warranty_calls(wb.fake)
    assert "image" not in call["body"] and "price" not in call["body"]
    assert "add the receipt in the app" in tap.answer.call_args.args[0]
    assert tap.answer.call_args.kwargs["show_alert"] is True


async def test_a_photo_telegram_no_longer_gives_still_adds_the_purchase(wb):
    state = new_state()
    card = await save_from_receipt(wb, state)
    tap, cb_data = tap_warranty(card, bot=downloading_bot(side_effect=RuntimeError("file is too old")))
    await receipt.on_add_warranty(tap, cb_data, state, wb.api)
    (call,) = warranty_calls(wb.fake)
    assert "image" not in call["body"]
    assert "couldn't get the photo again" in tap.answer.call_args.args[0]


async def test_a_deleted_expense_is_explained(wb):
    state = new_state()
    card = await save_from_receipt(wb, state)
    tap, cb_data = tap_warranty(card, bot=downloading_bot())
    (row,) = wb.fake.expenses()
    await wb.api.delete(row.id)
    await receipt.on_add_warranty(tap, cb_data, state, wb.api)
    assert tap.answer.call_args.kwargs["show_alert"] is True
    assert wb.fake.warranties == {}
    tap.message.edit_reply_markup.assert_not_awaited()


def test_the_toast_says_what_to_do_about_the_photo():
    added = {"created": True, "endsLabel": "22 Dec 2028", "photoSaved": False, "photoError": "File storage isn't configured."}
    text, alert = receipt.warranty_toast(added, {"f": "large"})
    assert text == "🛡 Covered until 22 Dec 2028. The photo wasn't kept: File storage isn't configured. Add the receipt in the app."
    assert alert is True
    saved = {**added, "photoSaved": True, "photoError": None}
    assert receipt.warranty_toast(saved, {"f": "x"}) == ("🛡 Covered until 22 Dec 2028 · receipt kept in Files", False)


def test_the_warranty_button_fits_telegram_and_dev_urls_are_left_out():
    expense_id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    assert len(WarrantyCb(id=uuid.UUID(expense_id).hex).pack().encode()) <= 64
    # Telegram refuses URL buttons to localhost: without an https link the card just loses the offer.
    assert button_texts(expense_actions(expense_id, warranty_url="http://localhost:3000/app/warranties/x"))[-1] == ["🏷 Category", "📝 Note"]
