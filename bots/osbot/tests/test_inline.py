"""Inline mode end to end (Telegram and the web API faked): owner only, the
message each kind sends, the exclusions, and answers that are never cached."""

from __future__ import annotations

import logging
from unittest.mock import AsyncMock

from aiogram.types import User

from osbot import app, inline, texts
from osbot.api import ApiUnreachable

from .conftest import OWNER, Tg, fake_api, shown_length

STRANGER = 9001

LINK = {
    "id": "link:l1",
    "kind": "link",
    "title": "Coffee <guide>",
    "description": "example.com · How to brew",
    "url": "https://example.com/guide?a=1&b=2",
    "text": None,
    "cut": False,
    "thumbnail": "https://example.com/icon.png",
}
ARTICLE = {
    "id": "article:n1",
    "kind": "article",
    "title": "On coffee",
    "description": "Published · All about coffee",
    "url": "https://os.example/writing/on-coffee",
    "text": None,
    "cut": False,
    "thumbnail": None,
}
PROJECT = {
    "id": "project:p1",
    "kind": "project",
    "title": "Coffee app",
    "description": "Project · Tracks beans",
    "url": "https://os.example/projects/coffee-app",
    "text": None,
    "cut": False,
    "thumbnail": "https://img.example/cover.jpg",
}
PAGE = {"id": "page:now", "kind": "page", "title": "Now", "description": "The /now page", "url": "https://os.example/now", "text": None, "cut": False, "thumbnail": None}
NOTE = {
    "id": "note:n2",
    "kind": "note",
    "title": "Coffee plan",
    "description": "🔒 Private note · Buy beans & filters",
    "url": None,
    "text": "Buy beans & filters\n\n• <grind> fine",
    "cut": False,
    "thumbnail": None,
}
IDEA = {"id": "idea:i1", "kind": "idea", "title": "Coffee club", "description": "Idea", "url": None, "text": "Monthly tasting", "cut": False, "thumbnail": None}
TASK = {"id": "task:t1", "kind": "task", "title": "Buy coffee", "description": "Task · due 2026-12-21", "url": None, "text": None, "cut": False, "thumbnail": None}

FOUND = {"query": "coffee", "items": [LINK, ARTICLE, PROJECT, PAGE, NOTE, IDEA, TASK], "failed": []}


def inline_tg(**overrides) -> Tg:
    return Tg(fake_api(**{"inline": AsyncMock(return_value=FOUND), **overrides}))


async def ask(tg: Tg, query: str, *, user: int = OWNER, chat_type: str | None = "sender") -> None:
    payload: dict = {"id": "iq1", "from": {"id": user, "is_bot": False, "first_name": "Someone"}, "query": query, "offset": ""}
    if chat_type:
        payload["chat_type"] = chat_type
    await tg.feed({"inline_query": payload})


def answer(tg: Tg):
    return tg.session.last("AnswerInlineQuery")


def by_id(tg: Tg) -> dict:
    return {r.id: r for r in answer(tg).results}


# --- owner only ------------------------------------------------------------------


async def test_the_owner_gets_results_personal_and_uncached():
    tg = inline_tg()
    await ask(tg, "  coffee  ")
    tg.api.inline.assert_awaited_once_with("coffee")
    sent = answer(tg)
    assert sent.inline_query_id == "iq1"
    assert sent.is_personal is True
    assert sent.cache_time == 0
    assert [r.id for r in sent.results] == ["link:l1", "article:n1", "project:p1", "page:now", "note:n2", "idea:i1", "task:t1"]


async def test_a_stranger_gets_nothing_and_the_app_is_never_asked(caplog):
    tg = inline_tg()
    with caplog.at_level(logging.INFO):
        await ask(tg, "secret plans", user=STRANGER)
        await ask(tg, "", user=STRANGER, chat_type="group")
    tg.api.inline.assert_not_awaited()
    sent = tg.session.of("AnswerInlineQuery")
    assert len(sent) == 2
    for s in sent:
        assert s.results == []
        assert s.is_personal is True
        assert s.cache_time == 0
        assert s.button is None
    # No refusal message anywhere, and the query text is not logged.
    assert tg.session.of("SendMessage") == []
    assert "secret plans" not in caplog.text
    assert "refused an inline query" in caplog.text


async def test_a_stranger_choosing_a_result_is_dropped():
    tg = inline_tg()
    await tg.feed({"chosen_inline_result": {"result_id": "link:l1", "from": {"id": STRANGER, "is_bot": False, "first_name": "Eve"}, "query": "x"}})
    assert tg.session.calls == []
    tg.api.inline.assert_not_awaited()


async def test_inline_queries_are_polled_for():
    tg = inline_tg()
    assert "inline_query" in tg.dp.resolve_used_update_types()


# --- empty query and failures ---------------------------------------------------


async def test_an_empty_query_asks_for_the_defaults():
    tg = inline_tg(inline=AsyncMock(return_value={"query": "", "items": [LINK, ARTICLE, PAGE], "failed": []}))
    await ask(tg, "")
    tg.api.inline.assert_awaited_once_with("")
    assert [r.id for r in answer(tg).results] == ["link:l1", "article:n1", "page:now"]
    assert answer(tg).button is None


async def test_no_defaults_shows_a_type_to_search_hint():
    tg = inline_tg(inline=AsyncMock(return_value={"query": "", "items": [], "failed": []}))
    await ask(tg, "")
    sent = answer(tg)
    assert sent.results == []
    assert sent.button.text == inline.TYPE_HINT
    assert sent.button.start_parameter == "inline"
    assert sent.cache_time == 0 and sent.is_personal is True


async def test_nothing_found_is_an_empty_list():
    tg = inline_tg(inline=AsyncMock(return_value={"query": "zzz", "items": [], "failed": []}))
    await ask(tg, "zzz")
    assert answer(tg).results == []
    assert answer(tg).button is None


async def test_the_app_down_says_so_above_the_results():
    tg = inline_tg(inline=AsyncMock(side_effect=ApiUnreachable("down")))
    await ask(tg, "coffee")
    sent = answer(tg)
    assert sent.results == []
    assert sent.button.text == inline.UNAVAILABLE
    assert sent.cache_time == 0 and sent.is_personal is True


async def test_a_long_query_is_cut_to_what_the_app_searches():
    tg = inline_tg()
    await ask(tg, "x" * 250)
    tg.api.inline.assert_awaited_once_with("x" * inline.MAX_QUERY)


# --- the message each kind sends ---------------------------------------------------


def content(tg: Tg, result_id: str):
    return by_id(tg)[result_id].input_message_content


async def test_urls_are_sent_with_their_title_and_a_preview():
    tg = inline_tg()
    await ask(tg, "coffee")
    results = by_id(tg)

    link = results["link:l1"]
    assert link.title == "🔗 Coffee <guide>"
    assert link.description == "example.com · How to brew"
    assert link.thumbnail_url == "https://example.com/icon.png"
    assert link.input_message_content.message_text == "<b>Coffee &lt;guide&gt;</b>\nhttps://example.com/guide?a=1&amp;b=2"
    assert link.input_message_content.parse_mode == "HTML"
    assert link.input_message_content.link_preview_options.is_disabled is False
    assert link.input_message_content.link_preview_options.url == "https://example.com/guide?a=1&b=2"

    for rid, emoji, url in [
        ("article:n1", "📰", "https://os.example/writing/on-coffee"),
        ("project:p1", "🗂", "https://os.example/projects/coffee-app"),
        ("page:now", "🌐", "https://os.example/now"),
    ]:
        assert results[rid].title.startswith(emoji + " ")
        message = results[rid].input_message_content
        assert message.message_text.endswith("\n" + url)
        assert message.link_preview_options.url == url
    assert results["project:p1"].thumbnail_url == "https://img.example/cover.jpg"
    assert results["article:n1"].thumbnail_url is None


async def test_a_private_note_is_sent_as_text_labelled_private_without_a_link():
    tg = inline_tg()
    await ask(tg, "coffee")
    note = by_id(tg)["note:n2"]
    assert note.title == "📝 Coffee plan"
    assert note.description.startswith("🔒 Private note")
    message = note.input_message_content
    assert message.message_text == "<b>Coffee plan</b>\n\nBuy beans &amp; filters\n\n• &lt;grind&gt; fine"
    assert message.link_preview_options.is_disabled is True
    assert "http" not in message.message_text


async def test_ideas_and_tasks_are_sent_as_their_text():
    tg = inline_tg()
    await ask(tg, "coffee")
    assert content(tg, "idea:i1").message_text == "<b>Coffee club</b>\n\nMonthly tasting"
    assert by_id(tg)["idea:i1"].title == "💡 Coffee club"
    assert content(tg, "task:t1").message_text == "<b>Buy coffee</b>"
    assert by_id(tg)["task:t1"].title == "✅ Buy coffee"
    assert content(tg, "task:t1").link_preview_options.is_disabled is True


def test_long_text_fits_one_message_counting_utf16():
    title = "Long"
    item = {**NOTE, "title": title, "text": "😀" * 3000}  # 6000 UTF-16 units
    html, preview = inline.message_html(item)
    assert preview is None
    body = html.split("\n\n", 1)[1]
    assert body.endswith("…")
    visible = f"{title}\n\n{body}"
    assert len(visible.encode("utf-16-le")) // 2 <= inline.MESSAGE_LIMIT
    assert len(body) == (inline.MESSAGE_LIMIT - len(title) - 2) // 2  # 2044 emoji and "…": no unit wasted


def test_a_long_text_is_cut_like_every_other_message():
    """The shared tg.fit: between lines when one is near, and the HTML escaped after the cut."""
    item = {**NOTE, "title": "Long", "text": "\n".join(f"{n}. a & b " + "word " * 10 for n in range(200))}
    html, _ = inline.message_html(item)
    body = html.split("\n\n", 1)[1]
    assert body.endswith(" a &amp; b " + "word " * 9 + "word\n…")
    assert shown_length(html) <= inline.MESSAGE_LIMIT


def test_results_skip_malformed_items_and_keep_twenty():
    many = [{**IDEA, "id": f"idea:{n}"} for n in range(30)]
    assert len(inline.results({"items": many})) == inline.RESULT_LIMIT
    assert inline.results({"items": [{"kind": "note"}, None, IDEA]})[0].id == "idea:i1"


def test_only_shareable_kinds_have_an_emoji():
    # The web API decides what can be shared; these are the kinds it sends.
    for kind in ["link", "article", "note", "project", "page", "idea", "task"]:
        assert texts.kind_emoji(kind) != "📌"


# --- start-up hint ---------------------------------------------------------------


async def test_start_up_logs_a_hint_when_inline_mode_is_off(caplog):
    bot = AsyncMock()
    bot.get_me.return_value = User(id=1, is_bot=True, first_name="osbot", supports_inline_queries=False)
    with caplog.at_level(logging.INFO):
        assert await app.check_inline_mode(bot) is False
    assert "/setinline" in caplog.text

    caplog.clear()
    bot.get_me.return_value = User(id=1, is_bot=True, first_name="osbot", supports_inline_queries=True)
    with caplog.at_level(logging.INFO):
        assert await app.check_inline_mode(bot) is True
    assert "/setinline" not in caplog.text

    bot.get_me.side_effect = RuntimeError("telegram down")
    assert await app.check_inline_mode(bot) is None

