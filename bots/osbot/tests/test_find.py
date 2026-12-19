"""/find end to end (Telegram and the web API faked)."""

from __future__ import annotations

from unittest.mock import AsyncMock

from aiogram.types import ForceReply

from osbot import find, texts
from osbot.api import ApiUnreachable

from .conftest import Tg, bot_message, buttons, fake_api

FOUND = {
    "query": "coffee",
    "items": [
        {"module": "notes", "moduleName": "Notes", "title": "Coffee <notes>", "meta": "12 Dec", "url": "https://os.example/app/notes/n1"},
        {"module": "tasks", "moduleName": "Tasks", "title": "Buy coffee", "meta": None, "url": "https://os.example/app/tasks?task=t1"},
        {"module": "budget", "moduleName": "Budget", "title": "Coffee beans", "meta": "−250 CZK", "url": "https://os.example/app/budget?tx=b1"},
        {"module": "weather", "moduleName": "Weather", "title": "Coffee weather", "meta": None, "url": "https://os.example/app/weather"},
        {"module": "links", "moduleName": "Links", "title": "Coffee guide", "meta": None, "url": "http://localhost:3000/app/links/l1"},
    ],
    "more": True,
    "failed": [],
}


def find_tg(**overrides) -> Tg:
    return Tg(fake_api(**{"find": AsyncMock(return_value=FOUND), **overrides}))


async def test_find_lists_the_results_with_numbered_link_buttons():
    tg = find_tg()
    await tg.send("/find coffee")
    tg.api.find.assert_awaited_once_with("coffee")
    sent = tg.session.last("SendMessage")
    assert sent.text == (
        "🔎 <b>coffee</b>\n\n"
        "<b>1.</b> 📝 Coffee &lt;notes&gt; · <i>12 Dec</i>\n"
        "<b>2.</b> ✅ Buy coffee\n"
        "<b>3.</b> 💸 Coffee beans · <i>−250 CZK</i>\n"
        "<b>4.</b> 🔹 Coffee weather\n"
        "<b>5.</b> 🔗 Coffee guide\n\n"
        "<i>More in the app's search (⌘K).</i>"
    )
    assert sent.reply_parameters.message_id == 1
    # A localhost URL can't be a button: that one is left out, the numbers stay.
    assert buttons(sent.reply_markup) == [
        ("↗ 1", "https://os.example/app/notes/n1"),
        ("↗ 2", "https://os.example/app/tasks?task=t1"),
        ("↗ 3", "https://os.example/app/budget?tx=b1"),
        ("↗ 4", "https://os.example/app/weather"),
    ]
    tg.api.capture.assert_not_awaited()


async def test_nothing_found_says_so():
    tg = find_tg(find=AsyncMock(return_value={"query": "zzz", "items": [], "more": False, "failed": ["files"]}))
    await tg.send("/find zzz")
    sent = tg.session.last("SendMessage")
    assert sent.text.startswith("🔎 <b>Nothing found</b> for “zzz”")
    assert "Not searched this time: files" in sent.text
    assert sent.reply_markup is None


async def test_find_without_text_asks_and_searches_the_answer():
    tg = find_tg()
    await tg.send("/find")
    prompt = tg.session.last("SendMessage")
    assert prompt.text == find.PROMPT
    assert isinstance(prompt.reply_markup, ForceReply)

    await tg.send("coffee", reply_to=bot_message("🔎 Find\nWhat are you looking for?"))
    tg.api.find.assert_awaited_once_with("coffee")
    tg.api.capture.assert_not_awaited()
    assert tg.session.last("SendMessage").text != texts.ASK_TARGET


async def test_too_long_is_refused_locally_and_failures_are_explained():
    tg = find_tg()
    await tg.send("/find " + "x" * 101)
    tg.api.find.assert_not_awaited()
    assert "too long" in tg.session.last("SendMessage").text

    tg.api.find = AsyncMock(side_effect=ApiUnreachable("down"))
    await tg.send("/find coffee")
    assert "isn't answering" in tg.session.last("SendMessage").text
