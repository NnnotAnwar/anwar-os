"""fit: every message cut to Telegram's 4096 characters without breaking its HTML."""

from __future__ import annotations

from osbot.markdown import balanced
from osbot.tg import TELEGRAM_LIMIT, fit, shown_length

from .conftest import shown_length as telegram_counts


def test_short_text_is_left_alone():
    assert fit("<b>Rent</b> &amp; bills") == "<b>Rent</b> &amp; bills"
    assert fit("<b>Rent</b>", tail="\n\n<i>Done</i>") == "<b>Rent</b>\n\n<i>Done</i>"


def test_it_counts_what_telegram_counts():
    assert shown_length("<b>a &amp; b</b>") == 5
    assert shown_length("👋") == 2  # UTF-16
    assert shown_length("<b>", html=False) == 3


def test_a_long_message_is_cut_between_lines_with_its_tags_closed():
    text = "\n".join(f"<b>{n}.</b> <i>item &amp; more {n}</i>" for n in range(1000))
    cut = fit(text)
    assert shown_length(cut) <= TELEGRAM_LIMIT and telegram_counts(cut) <= TELEGRAM_LIMIT
    assert balanced(cut)
    assert cut.endswith("</i>\n…")


def test_one_long_line_is_cut_inside_without_splitting_a_tag_or_an_entity():
    text = '<a href="https://x.test/">' + "&amp;" * 3000 + "</a> <pre>" + "&lt;" * 3000 + "</pre>"
    for limit in (100, 3001, 3002, TELEGRAM_LIMIT):
        cut = fit(text, limit)
        assert shown_length(cut) <= limit, limit
        assert balanced(cut), cut[-40:]
        body = cut.replace('<a href="https://x.test/">', "").replace("</a>", "").replace("<pre>", "").replace("</pre>", "")
        assert body.replace("&amp;", "").replace("&lt;", "").strip(" …") == "", body[-40:]
        assert cut.endswith("…") or cut.endswith("…</a>") or cut.endswith("…</pre>")


def test_the_tail_always_stays():
    cut = fit("x" * 5000, tail="\n\n<i>⏳ Working on it…</i>")
    assert shown_length(cut) <= TELEGRAM_LIMIT
    assert cut.endswith("…\n\n<i>⏳ Working on it…</i>")


def test_no_empty_tag_is_left_at_the_cut():
    cut = fit("a" * 10 + "<b>" + "b" * 10 + "</b>", 11)
    assert cut == "a" * 10 + "…"


def test_plain_text_counts_every_character():
    cut = fit("<b>" * 2000, 100, html=False)
    assert len(cut) == 100 and cut.endswith("…")


def test_emoji_count_twice():
    cut = fit("😀" * 3000)
    assert shown_length(cut) <= TELEGRAM_LIMIT
    assert len(cut) == TELEGRAM_LIMIT // 2  # 2047 emoji and "…"
