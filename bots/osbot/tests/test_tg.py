"""fit: every message cut to Telegram's 4096 characters without breaking its HTML."""

from __future__ import annotations

from aiogram.methods import AnswerCallbackQuery, EditMessageCaption, SendDocument, SendMediaGroup, SendPhoto
from aiogram.types import InputMediaPhoto, MessageEntity

from osbot.app import make_bot
from osbot.markdown import balanced
from osbot.tg import CAPTION_LIMIT, TELEGRAM_LIMIT, TOAST_LIMIT, fit, shown_length

from .conftest import FakeSession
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


# --- FitToTelegram: every text Telegram limits, on its way out ------------------------------


async def _sent(method):
    session = FakeSession()
    await make_bot("42:TEST", session=session)(method)
    return session.calls[-1]


async def test_a_long_toast_is_cut_to_telegrams_200_characters():
    sent = await _sent(AnswerCallbackQuery(callback_query_id="1", text="<b>" + "x" * 300, show_alert=True))
    assert len(sent.text) == TOAST_LIMIT and sent.text.startswith("<b>x") and sent.text.endswith("…")  # plain text: tags count
    short = await _sent(AnswerCallbackQuery(callback_query_id="1", text="Confirming…"))
    assert short.text == "Confirming…"


async def test_a_long_caption_is_cut_to_telegrams_1024_characters():
    caption = "\n".join(f"<b>{n}.</b> item &amp; more" for n in range(200))
    photo = await _sent(SendPhoto(chat_id=1, photo="file", caption=caption))
    assert shown_length(photo.caption) <= CAPTION_LIMIT and telegram_counts(photo.caption) <= CAPTION_LIMIT
    assert balanced(photo.caption) and photo.caption.endswith("\n…")
    edited = await _sent(EditMessageCaption(chat_id=1, message_id=2, caption=caption))
    assert shown_length(edited.caption) <= CAPTION_LIMIT
    album = await _sent(SendMediaGroup(chat_id=1, media=[InputMediaPhoto(media="a", caption=caption), InputMediaPhoto(media="b")]))
    assert shown_length(album.media[0].caption) <= CAPTION_LIMIT and album.media[1].caption is None
    plain_caption = await _sent(SendDocument(chat_id=1, document="file", caption="<" * 2000, parse_mode=None))
    assert len(plain_caption.caption) == CAPTION_LIMIT


async def test_a_caption_with_its_own_entities_is_left_alone():
    caption = "x" * 2000
    sent = await _sent(SendPhoto(chat_id=1, photo="file", caption=caption, caption_entities=[MessageEntity(type="bold", offset=0, length=3)]))
    assert sent.caption == caption
