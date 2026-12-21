"""/reading end to end (Telegram and the web API faked): the card, +1 ep, ✓ Done with a rating, and Page…."""

from __future__ import annotations

from unittest.mock import AsyncMock

from aiogram.types import ForceReply

from osbot import media as m
from osbot.api import ApiError, ApiUnreachable
from osbot.texts import kind_emoji

from .conftest import Tg, bot_message, buttons, fake_api

DUNE = "11111111-1111-4111-8111-111111111111"
SEVERANCE = "22222222-2222-4222-8222-222222222222"
FILM = "33333333-3333-4333-8333-333333333333"


def item(item_id: str, kind: str, title: str, creator: str = "", label: str = "", percent: int | None = None, rating: int | None = None) -> dict:
    return {
        "id": item_id,
        "kind": kind,
        "emoji": {"book": "📖", "film": "🎬", "series": "📺"}[kind],
        "title": title,
        "creator": creator,
        "label": label,
        "percent": percent,
        "rating": rating,
        "url": f"https://os.example/app/media/{item_id}",
    }


def card(*items: dict, total: int | None = None) -> dict:
    return {"items": list(items), "total": total or len(items), "year": "2026: 14 books, 31 films", "url": "https://os.example/app/media"}


BOOK = item(DUNE, "book", "Dune", "Frank Herbert", "p. 120 of 600 · 20 %", 20)
SHOW = item(SEVERANCE, "series", "Severance", "Apple TV", "S2 · E5")
MOVIE = item(FILM, "film", "Inception", "Christopher Nolan")
CARD = card(BOOK, SHOW, MOVIE)
NEXT_EP = {**card(BOOK, {**SHOW, "label": "S2 · E6"}, MOVIE), "item": {**SHOW, "label": "S2 · E6"}}
FINISHED = {**card(SHOW, MOVIE), "item": {**BOOK, "rating": 4}}
PAGED = {**card({**BOOK, "label": "p. 150 of 600 · 25 %", "percent": 25}, SHOW, MOVIE), "item": {**BOOK, "label": "p. 150 of 600 · 25 %"}}


def media_tg(**overrides) -> Tg:
    defaults = {
        "media": AsyncMock(return_value=CARD),
        "media_progress": AsyncMock(return_value=NEXT_EP),
        "media_done": AsyncMock(return_value=FINISHED),
    }
    return Tg(fake_api(**{**defaults, **overrides}))


# --- the card -------------------------------------------------------------------------


def test_the_card_lists_what_is_in_progress_with_buttons_per_kind():
    text = m.media_text(CARD)
    assert text.splitlines()[0] == "📚 <b>Reading & watching</b> · 2026: 14 books, 31 films"
    assert "<b>1.</b> 📖 Dune · <i>Frank Herbert</i>\n<code>▰▰▱▱▱▱▱▱▱▱</code> p. 120 of 600 · 20 %" in text
    assert "<b>2.</b> 📺 Severance · <i>Apple TV</i>\nS2 · E5" in text
    assert "<b>3.</b> 🎬 Inception · <i>Christopher Nolan</i>" in text
    assert buttons(m.media_keyboard(CARD)) == [
        ("1 · Page…", f"md:g:{DUNE}:0"),
        ("1 · ✓ Done", f"md:d:{DUNE}:0"),
        ("2 · +1 ep", f"md:e:{SEVERANCE}:0"),
        ("2 · ✓ Done", f"md:d:{SEVERANCE}:0"),
        ("3 · ✓ Done", f"md:d:{FILM}:0"),
        ("↗ Open", "https://os.example/app/media"),
        ("🔄 Refresh", "md:r::0"),
    ]


def test_an_empty_card_and_titles_are_escaped():
    assert "Nothing in progress" in m.media_text(card())
    text = m.media_text(card(item(FILM, "film", "<b>Bold</b>"), total=12))
    assert "&lt;b&gt;Bold&lt;/b&gt;" in text
    assert "+11 more in the app" in text


async def test_reading_and_media_show_the_card():
    tg = media_tg()
    await tg.send("/reading")
    assert tg.session.last("SendMessage").text == m.media_text(CARD)
    await tg.send("/media")
    assert len(tg.session.of("SendMessage")) == 2
    tg.api.capture.assert_not_awaited()


async def test_errors_offer_try_again():
    tg = media_tg(media=AsyncMock(side_effect=ApiUnreachable("down")))
    await tg.send("/reading")
    sent = tg.session.last("SendMessage")
    assert "isn't answering" in sent.text
    assert buttons(sent.reply_markup) == [("🔄 Try again", "rt:media:")]
    tg.api.media = AsyncMock(return_value=CARD)
    await tg.press("rt:media:")
    assert tg.session.last("EditMessageText").text == m.media_text(CARD)


# --- +1 ep and ✓ Done --------------------------------------------------------------------


async def test_next_episode_logs_and_redraws():
    tg = media_tg()
    await tg.press(f"md:e:{SEVERANCE}:0", message=bot_message("📚 Reading & watching"))
    tg.api.media_progress.assert_awaited_once_with(SEVERANCE, next_episode=True)
    assert tg.session.last("EditMessageText").text == m.media_text(NEXT_EP)
    assert tg.toast().text == "📺 Severance · S2 · E6"


async def test_done_asks_for_a_rating_then_marks_it_done():
    tg = media_tg()
    await tg.press(f"md:d:{DUNE}:0", message=bot_message("📚 Reading & watching"))
    asking = tg.session.last("EditMessageText")
    assert asking.text == m.rate_text(BOOK)
    assert buttons(asking.reply_markup) == [
        ("★", f"md:s:{DUNE}:1"),
        ("★★", f"md:s:{DUNE}:2"),
        ("★★★", f"md:s:{DUNE}:3"),
        ("★★★★", f"md:s:{DUNE}:4"),
        ("★★★★★", f"md:s:{DUNE}:5"),
        ("Skip", f"md:s:{DUNE}:0"),
        ("← Back", "md:b::0"),
    ]
    tg.api.media_done.assert_not_awaited()

    await tg.press(f"md:s:{DUNE}:4")
    tg.api.media_done.assert_awaited_once_with(DUNE, 4)
    assert tg.session.last("EditMessageText").text == m.media_text(FINISHED)
    assert tg.toast().text == "✓ Dune · ★★★★☆"


async def test_skip_finishes_without_a_rating_and_back_returns_to_the_card():
    tg = media_tg()
    await tg.press(f"md:s:{DUNE}:0")
    tg.api.media_done.assert_awaited_once_with(DUNE, None)
    await tg.press("md:b::0")
    assert tg.session.last("EditMessageText").text == m.media_text(CARD)


async def test_a_deleted_item_refreshes_the_card():
    tg = media_tg(media_done=AsyncMock(side_effect=ApiError(404, "gone", "That item no longer exists.")))
    await tg.press(f"md:s:{DUNE}:3")
    tg.api.media.assert_awaited_once()
    assert tg.session.last("EditMessageText").text == m.media_text(CARD)
    assert "That item no longer exists." in tg.toast().text


async def test_done_on_something_no_longer_in_progress():
    tg = media_tg()
    await tg.press("md:d:44444444-4444-4444-8444-444444444444:0")
    assert tg.toast().text == "That isn't in progress any more."


# --- Page… --------------------------------------------------------------------------------


async def test_page_prompts_with_a_link_and_the_answer_logs_and_redraws_the_card():
    tg = media_tg(media_progress=AsyncMock(return_value=PAGED))
    await tg.press(f"md:g:{DUNE}:0", message=bot_message("📚 Reading & watching", message_id=50))
    prompt = tg.session.last("SendMessage")
    assert prompt.text.startswith("<b>📖 Set page</b>\n")
    assert f'<a href="https://os.example/app/media/{DUNE}">Dune</a> · now p. 120 of 600 · 20 %' in prompt.text
    assert isinstance(prompt.reply_markup, ForceReply)

    await tg.send("150/600", reply_to=bot_message("📖 Set page\nDune · now p. 120 of 600", message_id=1000))
    tg.api.media_progress.assert_awaited_once_with(DUNE, page=150, total_pages=600)
    redrawn = tg.session.last("EditMessageText")
    assert (redrawn.message_id, redrawn.text) == (50, m.media_text(PAGED))
    assert tg.session.last("SendMessage").text == "📖 <b>Dune</b> · p. 150 of 600 · 25 %"
    tg.api.capture.assert_not_awaited()


async def test_after_a_restart_the_link_finds_the_book():
    tg = media_tg(media_progress=AsyncMock(return_value=PAGED))
    link = {"type": "text_link", "offset": 12, "length": 4, "url": f"https://os.example/app/media/{DUNE}"}
    await tg.send("p. 151", reply_to=bot_message("📖 Set page\nDune", message_id=900, entities=[link]))
    tg.api.media_progress.assert_awaited_once_with(DUNE, page=151, total_pages=None)
    assert tg.session.last("SendMessage").text == m.media_text(PAGED)


async def test_page_answers_that_are_not_pages_or_for_unknown_books():
    tg = media_tg()
    link = {"type": "text_link", "offset": 12, "length": 4, "url": f"https://os.example/app/media/{DUNE}"}
    await tg.send("chapter three", reply_to=bot_message("📖 Set page\nDune", message_id=900, entities=[link]))
    assert "Send a page number" in tg.session.last("SendMessage").text
    await tg.send("150", reply_to=bot_message("📖 Set page\nDune", message_id=901))
    assert "I don't know which book" in tg.session.last("SendMessage").text
    tg.api.media_progress.assert_not_awaited()
    tg.api.capture.assert_not_awaited()


def test_parse_page():
    assert m.parse_page("150") == (150, None)
    assert m.parse_page(" 150/600 ") == (150, 600)
    assert m.parse_page("150 of 600") == (150, 600)
    assert m.parse_page("p.42") == (42, None)
    assert m.parse_page("150/0") is None
    assert m.parse_page("-3") is None
    assert m.parse_page("") is None


def test_saved_cards_have_their_own_emoji():
    assert kind_emoji("book") == "📖"
    assert kind_emoji("film") == "🎬"
