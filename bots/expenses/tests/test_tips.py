""""Tips today?" after a shift: asked once when due, answered by reply or a bare amount, saved as income."""

from __future__ import annotations

from types import SimpleNamespace

from expenses_bot.handlers import expense
from expenses_bot.handlers import tips as tips_handlers
from expenses_bot.tips import TipsCb, TipsMemory, answer_amount, prompt_day, prompt_text, tips_once

from .tg import USER_ID, fake_bot, fake_callback, fake_message, last_text, new_state

SHIFT = {"title": "Смена — San Carlo", "location": "San Carlo", "from": "11:00", "to": "23:00"}


def due(day: str = "2026-12-11") -> dict:
    return {"due": True, "date": day, "label": "Fri 11 Dec", "shift": SHIFT}


def reply_to(text: str, prompt: str):
    message = fake_message(text)
    message.reply_to_message = SimpleNamespace(text=prompt, from_user=SimpleNamespace(is_bot=True))
    return message


async def answers(message, memory: TipsMemory) -> dict | bool:
    return await tips_handlers.TipsAnswer()(message, tips=memory)


def test_prompt_names_its_day_and_shift():
    text = prompt_text("2026-12-11", SHIFT)
    assert text.startswith("<b>💶 Tips · Fri 11 Dec 2026</b>")
    assert "Смена — San Carlo · 11:00–23:00" in text
    assert prompt_day(text.replace("<b>", "").replace("</b>", "")) == "2026-12-11"
    assert prompt_day("✅ Saved") is None


def test_answer_amounts():
    assert answer_amount("850") == 85000
    assert answer_amount("850 kč") == 85000
    assert answer_amount("12,50") == 1250
    assert answer_amount("0") == 0
    assert answer_amount("нет") == 0
    assert answer_amount("250 coffee") is None


async def test_asks_once_when_due_and_acks(budget):
    api, fake = budget.api, budget.fake
    bot, memory = fake_bot(), TipsMemory()
    assert await tips_once(bot, api, USER_ID, memory) is False  # not due
    bot.send_message.assert_not_awaited()

    fake.tips_due = due()
    assert await tips_once(bot, api, USER_ID, memory) is True
    sent = bot.send_message.call_args
    assert sent.args[0] == USER_ID and "💶 Tips · Fri 11 Dec 2026" in sent.args[1]
    assert sent.kwargs["reply_markup"].force_reply is True
    assert fake.tips_acks == ["2026-12-11"]
    assert memory.pending() == "2026-12-11"
    # The web app said due again (say the ack was lost): asked once per run anyway.
    assert await tips_once(bot, api, USER_ID, memory) is False


async def test_reply_saves_income_and_undo_removes_it(budget):
    api, fake = budget.api, budget.fake
    memory = TipsMemory()
    prompt = prompt_text("2026-12-11", SHIFT).replace("<b>", "").replace("</b>", "")
    message = reply_to("850", prompt)
    match = await answers(message, memory)
    assert match == {"tips_day": "2026-12-11"}
    await tips_handlers.on_tips(message, "2026-12-11", memory, api)
    card = message.answer.call_args
    assert "💶 <b>850 CZK</b> tips · Fri 11 Dec" in card.args[0]
    assert "December so far: 850 CZK" in card.args[0]
    (row,) = fake.tips()
    assert (row.amount_minor, row.occurred_on.isoformat()) == (85000, "2026-12-11")
    assert fake.expenses() == []  # income, not spending

    data = TipsCb(action="u", id=row.id)
    callback = fake_callback(data.pack())
    await tips_handlers.on_undo(callback, data, api)
    assert fake.tips() == []
    assert "Tips removed" in callback.message.edit_text.call_args.args[0]


async def test_bare_amount_after_the_prompt_counts_and_zero_saves_nothing(budget):
    api, fake = budget.api, budget.fake
    memory = TipsMemory(day="2026-12-11", sent_at=__import__("time").time())
    bare = fake_message("0")
    assert await answers(bare, memory) == {"tips_day": "2026-12-11"}
    await tips_handlers.on_tips(bare, "2026-12-11", memory, api)
    assert "No tips logged for Fri 11 Dec" in last_text(bare.answer)
    assert fake.tips() == [] and memory.pending() is None


async def test_ordinary_expenses_are_left_alone(budget):
    api, fake = budget.api, budget.fake
    memory = TipsMemory(day="2026-12-11", sent_at=__import__("time").time())
    # "250 coffee" isn't a tips answer even right after the prompt: it's an expense.
    entry = fake_message("250 coffee")
    assert await answers(entry, memory) is False
    await expense.quick_entry(entry, new_state(), api)
    assert fake.tips() == []
    # With no prompt pending, a bare "850" is an expense too.
    assert await answers(fake_message("850"), TipsMemory()) is False
    # A reply to some other bot message isn't a tips answer.
    assert await answers(reply_to("850", "✅ Saved · 250 CZK"), memory) is False
