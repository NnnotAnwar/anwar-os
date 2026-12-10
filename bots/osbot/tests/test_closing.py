"""The closing checklist: sent once when due, ticked item by item, /closing on demand."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

from osbot.api import ApiError, ApiUnreachable
from osbot.closing import ClosingCb, ClosingMemory, closing_keyboard, closing_once, closing_text

DAY = "2026-12-11"
SHIFT = {"title": "Смена — San Carlo", "location": "San Carlo", "from": "11:00", "to": "23:00"}


def card(done: tuple[bool, ...] = (False, False)) -> dict:
    items = [{"line": 1, "text": "Lights off", "done": done[0]}, {"line": 2, "text": "Count the till", "done": done[1]}]
    return {
        "date": DAY,
        "label": "Fri 11 Dec",
        "shift": SHIFT,
        "ready": True,
        "hint": None,
        "items": items,
        "done": sum(done),
        "total": 2,
        "url": "https://os.example/app/notes/n1",
    }


def buttons(markup) -> list[tuple[str, str]]:
    return [(b.text, b.callback_data or b.url) for row in markup.inline_keyboard for b in row]


class FakeBot:
    def __init__(self, fail: bool = False):
        self.sent: list[SimpleNamespace] = []
        self.fail = fail

    async def send_message(self, chat_id, text, reply_markup=None):
        if self.fail:
            raise RuntimeError("telegram down")
        self.sent.append(SimpleNamespace(chat_id=chat_id, text=text, reply_markup=reply_markup))
        return SimpleNamespace(message_id=len(self.sent))


def test_the_card_and_its_buttons():
    text = closing_text(card((True, False)))
    assert "🧹 <b>Closing · Fri 11 Dec</b>" in text and "1 of 2 done" in text and "Смена — San Carlo" in text
    assert "All done" in closing_text(card((True, True)))
    assert buttons(closing_keyboard(card((True, False)))) == [
        ("✅ Lights off", ClosingCb(action="t", line=1, d=DAY).pack()),
        ("⬜ Count the till", ClosingCb(action="t", line=2, d=DAY).pack()),
        ("↗ Open note", "https://os.example/app/notes/n1"),
        ("🔄 Refresh", ClosingCb(action="r", d=DAY).pack()),
        ("↺ Start over", ClosingCb(action="s", d=DAY).pack()),
    ]
    # Nothing ticked: nothing to start over.
    assert "↺ Start over" not in [t for t, _ in buttons(closing_keyboard(card()))]
    # The first tap asks; only the second clears.
    assert buttons(closing_keyboard(card((True, False)), confirm_reset=True))[-2:] == [
        ("↺ Yes, clear every tick", ClosingCb(action="S", d=DAY).pack()),
        ("✖ Keep", ClosingCb(action="r", d=DAY).pack()),
    ]
    missing = {"ready": False, "hint": "Make a note titled “Закрытие смены”…"}
    assert "Make a note titled" in closing_text(missing)


async def test_sent_once_when_due_then_acked():
    api = SimpleNamespace(closing_due=AsyncMock(return_value={"due": True, "date": DAY, "card": card()}), ack_closing=AsyncMock(return_value=1))
    bot, memory = FakeBot(), ClosingMemory()
    assert await closing_once(bot, api, 42, memory) is True
    assert bot.sent[0].text == closing_text(card()) and bot.sent[0].chat_id == 42
    api.ack_closing.assert_awaited_once_with(DAY)
    # Said due again (the ack was lost): not twice in one run.
    assert await closing_once(bot, api, 42, memory) is False
    assert len(bot.sent) == 1


async def test_nothing_when_not_due_down_or_telegram_fails():
    not_due = SimpleNamespace(closing_due=AsyncMock(return_value={"due": False, "date": DAY, "card": None}), ack_closing=AsyncMock())
    assert await closing_once(FakeBot(), not_due, 42) is False
    down = SimpleNamespace(closing_due=AsyncMock(side_effect=ApiUnreachable("down")), ack_closing=AsyncMock())
    assert await closing_once(FakeBot(), down, 42) is False
    ok = SimpleNamespace(closing_due=AsyncMock(return_value={"due": True, "date": DAY, "card": card()}), ack_closing=AsyncMock())
    assert await closing_once(FakeBot(fail=True), ok, 42) is False
    ok.ack_closing.assert_not_awaited()  # tried again next minute


async def test_ticking_an_item_redraws_the_list(monkeypatch):
    from osbot.handlers import closing as handler

    message = SimpleNamespace()
    edits: list = []

    async def fake_edit(msg, text, markup=None):
        edits.append((text, markup))

    monkeypatch.setattr(handler, "accessible", lambda cb: message)
    monkeypatch.setattr(handler, "edit", fake_edit)
    api = SimpleNamespace(toggle_closing=AsyncMock(return_value=card((True, False))), closing=AsyncMock(return_value=card()))
    callback = SimpleNamespace(answer=AsyncMock())
    data = ClosingCb(action="t", line=1, d=DAY)
    await handler.on_closing(callback, data, api)
    api.toggle_closing.assert_awaited_once_with(1, DAY)
    assert "1 of 2 done" in edits[-1][0]

    # The note changed meanwhile (409): the list is drawn as it stands now.
    api.toggle_closing = AsyncMock(side_effect=ApiError(409, "changed", "The list changed"))
    await handler.on_closing(callback, data, api)
    assert "0 of 2 done" in edits[-1][0]
    callback.answer.assert_awaited_with("The list changed in the note.")


async def test_start_over_asks_then_clears(monkeypatch):
    from osbot.handlers import closing as handler

    edits: list = []

    async def fake_edit(msg, text, markup=None):
        edits.append((text, markup))

    monkeypatch.setattr(handler, "accessible", lambda cb: object())
    monkeypatch.setattr(handler, "edit", fake_edit)
    api = SimpleNamespace(closing=AsyncMock(return_value=card((True, True))), reset_closing=AsyncMock(return_value=card()))
    callback = SimpleNamespace(answer=AsyncMock())

    await handler.on_closing(callback, ClosingCb(action="s", d=DAY), api)
    api.reset_closing.assert_not_awaited()
    assert ("↺ Yes, clear every tick", ClosingCb(action="S", d=DAY).pack()) in buttons(edits[-1][1])

    await handler.on_closing(callback, ClosingCb(action="S", d=DAY), api)
    api.reset_closing.assert_awaited_once_with(DAY)
    assert "0 of 2 done" in edits[-1][0]
    callback.answer.assert_awaited_with("Started over: nothing ticked.")
