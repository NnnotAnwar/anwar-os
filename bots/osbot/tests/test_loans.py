"""Lent & borrowed: /lent and /borrowed, 🤝 Lent in "Save this to…" (a voice transcript too),
reminder cards sent once from the loop, ✓ Returned / ⏰ 1 week / ↩ Undo, and the weekly line."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import SendMessage
from aiogram.types import ForceReply

from osbot import app, texts
from osbot.api import ApiError, ApiUnreachable
from osbot.digest import weekly_text
from osbot.loans import LoanCb, loan_keyboard, loan_text, loans_line, loans_once

from .conftest import TARGETS, Tg, bot_message, buttons, fake_api, user_message
from .test_digest import WEEKLY

L1 = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
L2 = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
URL = f"https://os.example/app/loans/{L1}"

ITEM = {
    "id": L1,
    "direction": "lent",
    "title": "Drill",
    "name": "Petr Novák",
    "sinceLabel": "8 Dec 2026",
    "daysOut": 14,
    "expectedLabel": None,
    "overdueDays": None,
    "late": False,
    "sendLabel": "22 Dec",
    "balance": None,
    "note": "",
    "key": f"{L1}:2026-12-22",
    "url": URL,
}


def item(**changes):
    return {**ITEM, **changes}


# --- capture: commands, Save this to…, voice ------------------------------------------------

SAVED = {"kind": "lent", "id": L1, "title": "Drill → Petr Novák", "url": URL, "duplicate": False}
WITH_LOANS = {
    **TARGETS,
    "targets": [
        *TARGETS["targets"],
        {"kind": "lent", "label": "Lent", "button": "🤝 Lent", "needsUrl": False},
        {"kind": "borrowed", "label": "Borrowed", "button": "↩ Borrowed", "needsUrl": False},
    ],
}


def capture_tg(**overrides) -> Tg:
    return Tg(fake_api(**{"capture": AsyncMock(return_value=SAVED), "capture_targets": AsyncMock(return_value=WITH_LOANS), **overrides}))


async def test_lent_saves_the_line_as_is_for_the_web_app_to_read():
    tg = capture_tg()
    await tg.send("/lent Petr drill")
    tg.api.capture.assert_awaited_once_with("lent", "Petr drill", None)
    sent = tg.session.last("SendMessage")
    assert sent.text == "🤝 <b>Lent out</b>\nDrill → Petr Novák"
    keys = buttons(sent.reply_markup)
    assert keys[0] == ("↗ Open", URL)
    assert keys[1][0] == "↩ Undo" and keys[1][1].startswith(f"cu:lent:{L1}:")


async def test_borrowed_with_money():
    saved = {**SAVED, "kind": "borrowed", "title": "CZK 500 ← Anna"}
    tg = capture_tg(capture=AsyncMock(return_value=saved))
    await tg.send("/borrowed Anna 500 czk")
    tg.api.capture.assert_awaited_once_with("borrowed", "Anna 500 czk", None)
    assert tg.session.last("SendMessage").text == "↩ <b>Borrowed</b>\nCZK 500 ← Anna"


async def test_without_text_it_asks_and_the_answer_is_saved():
    tg = capture_tg()
    await tg.send("/lent")
    prompt = tg.session.last("SendMessage")
    assert prompt.text == texts.prompt_text("lent")
    assert isinstance(prompt.reply_markup, ForceReply)
    await tg.send("Petr drill", reply_to=bot_message(texts.PROMPTS["lent"][0] + "\nTo whom, and what?"))
    tg.api.capture.assert_awaited_once_with("lent", "Petr drill", None)


async def test_lent_and_borrowed_are_offered_in_save_this_to():
    tg = capture_tg()
    await tg.send("дал Пете дрель")
    keys = buttons(tg.session.last("SendMessage").reply_markup)
    assert ("🤝 Lent", "cap:lent") in keys
    assert ("↩ Borrowed", "cap:borrowed") in keys
    await tg.press("cap:lent", message=bot_message(texts.ASK_TARGET, reply_to=user_message("дал Пете дрель")))
    tg.api.capture.assert_awaited_once_with("lent", "дал Пете дрель", None)
    assert tg.session.last("EditMessageText").text == "🤝 <b>Lent out</b>\nDrill → Petr Novák"


async def test_a_voice_transcript_goes_to_lent_through_the_same_buttons():
    # After ↩ Undo of the Inbox save, the card under "🎙 Heard" offers the destinations again.
    tg = capture_tg()
    heard = bot_message("🎙 Heard\nдал Пете дрель", message_id=1000, reply_to=user_message("", message_id=1))
    await tg.press("cap:lent", message=bot_message(texts.removed_text(offer_again=True), reply_to=heard))
    tg.api.capture.assert_awaited_once_with("lent", "дал Пете дрель", None)


async def test_a_line_the_app_cannot_read_shows_its_explanation():
    hint = "Who and what? E.g. “Petr drill” or “Anna 500 czk”."
    tg = capture_tg(capture=AsyncMock(side_effect=ApiError(422, "not_captured", hint)))
    await tg.send("/lent drill")
    assert "Who and what?" in tg.session.last("SendMessage").text


def test_commands_and_help():
    assert [c.command for c in app.COMMANDS if c.command in ("lent", "borrowed")] == ["lent", "borrowed"]
    assert "/lent, /borrowed" in texts.HELP
    assert "🤝 Something lent or borrowed" in texts.HELP


# --- the card -------------------------------------------------------------------------------


def test_the_card_says_what_who_and_how_long():
    assert loan_text(ITEM) == "🤝 <b>Drill</b> · lent to Petr Novák 14 days ago\n<i>Still out?</i>"
    borrowed = loan_text(item(direction="borrowed", title="CZK 500", name="Anna", daysOut=1))
    assert borrowed.startswith("↩ <b>CZK 500</b> · borrowed from Anna yesterday\n<i>Still have it?</i>")


def test_the_agreed_day_overdue_money_late_and_note():
    assert "<i>Due back today, 22 Dec 2026</i>" in loan_text(item(expectedLabel="22 Dec 2026", overdueDays=0))
    assert "<i>Was due back 15 Dec 2026 (7 days ago)</i>" in loan_text(item(expectedLabel="15 Dec 2026", overdueDays=7))
    text = loan_text(item(late=True, balance="Petr owes you CZK 1,500", note="With the\n\ncase <b>"))
    assert "Meant for 22 Dec; I was offline then." in text
    assert text.endswith("\nPetr owes you CZK 1,500\nWith the case &lt;b&gt;")
    assert "&lt;Big&gt; &amp; drill" in loan_text(item(title="<Big> & drill"))


def test_buttons_returned_a_week_and_open():
    assert buttons(loan_keyboard(ITEM)) == [("✓ Returned", f"ln:r:{L1}"), ("⏰ 1 week", f"ln:w:{L1}"), ("↗ Open", URL)]
    assert len(LoanCb(action="u", id=L1).pack().encode()) <= 64


# --- the weekly review ----------------------------------------------------------------------

LINE = {"lent": {"count": 3, "overdue": 1}, "borrowed": {"count": 1, "overdue": 0}, "url": "https://os.example/app/loans"}


def test_the_weekly_line():
    assert loans_line(LINE) == ["", "🤝 3 things lent out (<b>1 overdue</b>) · 1 borrowed"]
    assert loans_line({**LINE, "lent": {"count": 0, "overdue": 0}}) == ["", "🤝 1 thing borrowed"]
    assert loans_line({**LINE, "lent": {"count": 1, "overdue": 0}, "borrowed": {"count": 0, "overdue": 0}}) == ["", "🤝 1 thing lent out"]
    assert loans_line(None) == []


def test_the_weekly_review_shows_the_line():
    assert "🤝 3 things lent out" in weekly_text({**WEEKLY, "loans": LINE})
    assert "🤝" not in weekly_text({**WEEKLY, "loans": None})


# --- the loop -------------------------------------------------------------------------------


class FakeBot:
    def __init__(self, fail: bool = False):
        self.sent: list[SimpleNamespace] = []
        self.fail = fail

    async def send_message(self, chat_id, text, reply_markup=None):
        if self.fail:
            raise TelegramBadRequest(method=SendMessage(chat_id=chat_id, text=text), message="chat not found")
        self.sent.append(SimpleNamespace(chat_id=chat_id, text=text, reply_markup=reply_markup))
        return self.sent[-1]


def due(*items):
    return {"today": "2026-12-22", "time": "10:00", "reminderTime": "10:00", "items": list(items), "url": "https://os.example/app/loans"}


async def test_one_card_per_loan_each_acked_after_sending():
    second = item(id=L2, direction="borrowed", title="Ladder", name="Anna", key=f"{L2}:2026-12-22")
    bot = FakeBot()
    api = SimpleNamespace(loans_due=AsyncMock(return_value=due(ITEM, second)), ack_loans=AsyncMock(return_value=1))
    assert await loans_once(bot, api, 42) == 2
    assert [m.text.split("\n")[0] for m in bot.sent] == [
        "🤝 <b>Drill</b> · lent to Petr Novák 14 days ago",
        "↩ <b>Ladder</b> · borrowed from Anna 14 days ago",
    ]
    assert [c.args[0] for c in api.ack_loans.await_args_list] == [[ITEM["key"]], [second["key"]]]


async def test_nothing_due_the_app_down_or_telegram_failing_sends_and_acks_nothing():
    bot = FakeBot()
    api = SimpleNamespace(loans_due=AsyncMock(return_value=due()), ack_loans=AsyncMock())
    assert await loans_once(bot, api, 42) == 0
    down = SimpleNamespace(loans_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_loans=AsyncMock())
    assert await loans_once(bot, down, 42) == 0
    failing = SimpleNamespace(loans_due=AsyncMock(return_value=due(ITEM)), ack_loans=AsyncMock())
    assert await loans_once(FakeBot(fail=True), failing, 42) == 0
    api.ack_loans.assert_not_awaited()
    failing.ack_loans.assert_not_awaited()
    assert bot.sent == []


async def test_a_failing_ack_does_not_repeat_the_card_every_minute():
    bot = FakeBot()
    api = SimpleNamespace(loans_due=AsyncMock(return_value=due(ITEM)), ack_loans=AsyncMock(side_effect=ApiUnreachable("down")))
    sent: set[str] = set()
    assert await loans_once(bot, api, 42, sent) == 1
    assert await loans_once(bot, api, 42, sent) == 0
    assert len(bot.sent) == 1


# --- the buttons ----------------------------------------------------------------------------


def card_message():
    return bot_message("🤝 Drill · lent to Petr Novák 14 days ago\nStill out?", reply_markup=loan_keyboard(ITEM).model_dump(exclude_none=True))


async def test_returned_marks_it_back_and_offers_undo():
    tg = Tg(fake_api(loan_returned=AsyncMock(return_value={"id": L1, "title": "Drill", "name": "Petr", "closedOn": "2026-12-22", "url": URL})))
    await tg.press(f"ln:r:{L1}", message=card_message())
    tg.api.loan_returned.assert_awaited_once_with(L1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("\n\n<i>✓ Returned today</i>")
    assert buttons(edited.reply_markup) == [("↩ Undo", f"ln:u:{L1}"), ("↗ Open", URL)]
    assert tg.toast().text == "✓ Returned"


async def test_undo_puts_it_back_out_with_the_buttons():
    tg = Tg(fake_api(loan_reopen=AsyncMock(return_value={"id": L1, "title": "Drill", "name": "Petr", "url": URL})))
    returned = bot_message(
        "🤝 Drill · lent to Petr Novák 14 days ago\nStill out?\n\n✓ Returned today",
        reply_markup={"inline_keyboard": [[{"text": "↩ Undo", "callback_data": f"ln:u:{L1}"}, {"text": "↗ Open", "url": URL}]]},
    )
    await tg.press(f"ln:u:{L1}", message=returned)
    tg.api.loan_reopen.assert_awaited_once_with(L1)
    edited = tg.session.last("EditMessageText")
    assert "✓ Returned" not in edited.text
    assert edited.text.endswith("<i>↩ Undone · still out</i>")
    assert buttons(edited.reply_markup) == buttons(loan_keyboard(ITEM))


async def test_a_week_keeps_only_the_link():
    tg = Tg(fake_api(loan_snooze=AsyncMock(return_value={"id": L1, "title": "Drill", "until": "2026-12-29", "label": "29 Dec", "time": "10:00"})))
    await tg.press(f"ln:w:{L1}", message=card_message())
    tg.api.loan_snooze.assert_awaited_once_with(L1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.endswith("<i>⏰ I'll ask again on 29 Dec at 10:00</i>")
    assert buttons(edited.reply_markup) == [("↗ Open", URL)]
    assert tg.toast().text == "⏰ Until 29 Dec"


async def test_a_deleted_loan_explains_and_drops_the_buttons():
    tg = Tg(fake_api(loan_returned=AsyncMock(side_effect=ApiError(404, "gone", "That entry doesn't exist anymore."))))
    await tg.press(f"ln:r:{L1}", message=card_message())
    assert "doesn't exist anymore" in tg.toast().text
    assert buttons(tg.session.last("EditMessageReplyMarkup").reply_markup) == [("↗ Open", URL)]


async def test_an_unknown_action_is_stale():
    tg = Tg(fake_api(loan_returned=AsyncMock()))
    await tg.press(f"ln:zzz:{L1}", message=card_message())
    tg.api.loan_returned.assert_not_awaited()
    assert tg.toast().text == texts.STALE
