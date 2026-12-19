"""/goals end to end (Telegram and the web API faked), and the goals line of the brief and the weekly review."""

from __future__ import annotations

from unittest.mock import AsyncMock

from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import EditMessageText
from aiogram.types import ForceReply

from osbot import goals as g
from osbot.api import ApiError, ApiUnreachable
from osbot.brief import brief_text
from osbot.digest import weekly_text

from .conftest import Tg, bot_message, buttons, fake_api

BOOKS = "11111111-1111-4111-8111-111111111111"
SITE = "22222222-2222-4222-8222-222222222222"


def goal(goal_id: str, title: str, label: str, percent: int | None, pace: str | None, measurable: bool) -> dict:
    return {
        "id": goal_id,
        "title": title,
        "label": label,
        "percent": percent,
        "pace": pace,
        "measurable": measurable,
        "current": 12,
        "target": 20 if measurable else None,
        "unit": "books" if measurable else "",
        "url": f"https://os.example/app/goals/{goal_id}",
    }


def card(*goals: dict, total: int | None = None) -> dict:
    return {"year": 2026, "yearPercent": 97, "goals": list(goals), "total": total or len(goals), "url": "https://os.example/app/goals"}


CARD = card(goal(BOOKS, "Read 20 books", "12 of 20 books", 60, "behind", True), goal(SITE, "Ship the site", "3 of 8 tasks", 38, "behind", False))
LOGGED = {**card(goal(BOOKS, "Read 20 books", "13 of 20 books", 65, "behind", True)), "goal": goal(BOOKS, "Read 20 books", "13 of 20 books", 65, None, True)}


def goals_tg(**overrides) -> Tg:
    defaults = {"goals": AsyncMock(return_value=CARD), "goal_log": AsyncMock(return_value=LOGGED), "goal_set": AsyncMock(return_value=LOGGED)}
    return Tg(fake_api(**{**defaults, **overrides}))


# --- the card -------------------------------------------------------------------------


def test_the_card_has_a_bar_per_goal_and_buttons_for_numbers():
    text = g.goals_text(CARD)
    assert text.splitlines()[0] == "🎯 <b>Goals 2026</b> · 97 % of the year gone"
    assert "<b>1.</b> Read 20 books\n<code>▰▰▰▰▰▰▱▱▱▱</code> 12 of 20 books · 60 % · 🟠 behind" in text
    assert "<b>2.</b> Ship the site\n<code>▰▰▰▰▱▱▱▱▱▱</code> 3 of 8 tasks · 38 %" in text
    assert buttons(g.goals_keyboard(CARD)) == [
        ("1 · +1", f"gl:p:{BOOKS}"),
        ("1 · Set…", f"gl:s:{BOOKS}"),
        ("↗ Open", "https://os.example/app/goals"),
        ("🔄 Refresh", "gl:r:"),
    ]


def test_goals_without_a_measure_and_none_at_all():
    text = g.goals_text(card(goal(SITE, "Be <kind>", "No measure yet", None, None, False), total=12))
    assert "<b>1.</b> Be &lt;kind&gt;\n<i>No measure yet</i>" in text
    assert "+11 more in the app" in text
    assert "+1 or Set…" not in text
    assert "No active goals this year" in g.goals_text(card())


async def test_goals_command_shows_the_card():
    tg = goals_tg()
    await tg.send("/goals")
    sent = tg.session.last("SendMessage")
    assert sent.text == g.goals_text(CARD)
    assert ("1 · +1", f"gl:p:{BOOKS}") in buttons(sent.reply_markup)


async def test_goals_errors_offer_try_again():
    tg = goals_tg(goals=AsyncMock(side_effect=ApiUnreachable("down")))
    await tg.send("/goals")
    sent = tg.session.last("SendMessage")
    assert "isn't answering" in sent.text
    assert buttons(sent.reply_markup) == [("🔄 Try again", "rt:goals:")]
    tg.api.goals = AsyncMock(return_value=CARD)
    await tg.press("rt:goals:")
    assert tg.session.last("EditMessageText").text == g.goals_text(CARD)


async def test_plus_one_logs_and_redraws_the_card():
    tg = goals_tg()
    await tg.press(f"gl:p:{BOOKS}", message=bot_message("🎯 Goals 2026"))
    tg.api.goal_log.assert_awaited_once_with(BOOKS, 1)
    assert tg.session.last("EditMessageText").text == g.goals_text(LOGGED)
    assert tg.toast().text == "🎯 Read 20 books · 13 of 20 books"


async def test_plus_one_on_a_deleted_goal_refreshes_the_card():
    tg = goals_tg(goal_log=AsyncMock(side_effect=ApiError(404, "gone", "That goal no longer exists.")))
    await tg.press(f"gl:p:{BOOKS}")
    tg.api.goals.assert_awaited_once()
    assert tg.session.last("EditMessageText").text == g.goals_text(CARD)
    assert "That goal no longer exists." in tg.toast().text


async def test_refresh():
    tg = goals_tg()
    await tg.press("gl:r:")
    assert tg.session.last("EditMessageText").text == g.goals_text(CARD)
    assert tg.toast().text is None


# --- Set… --------------------------------------------------------------------------------


async def test_set_prompts_with_a_link_and_the_answer_sets_and_redraws_the_card():
    tg = goals_tg()
    await tg.press(f"gl:s:{BOOKS}", message=bot_message("🎯 Goals 2026", message_id=50))
    prompt = tg.session.last("SendMessage")
    assert prompt.text.startswith("<b>🎯 Set progress</b>\n")
    assert f'<a href="https://os.example/app/goals/{BOOKS}">Read 20 books</a> · now 12 of 20 books' in prompt.text
    assert isinstance(prompt.reply_markup, ForceReply)

    answered = bot_message("🎯 Set progress\nRead 20 books · now 12 of 20 books", message_id=1000)
    await tg.send("15,5", reply_to=answered)
    tg.api.goal_set.assert_awaited_once_with(BOOKS, 15.5)
    redrawn = tg.session.last("EditMessageText")
    assert (redrawn.message_id, redrawn.text) == (50, g.goals_text(LOGGED))
    assert tg.session.last("SendMessage").text == "🎯 <b>Read 20 books</b> · 13 of 20 books"


async def test_after_a_restart_the_link_finds_the_goal_and_a_fresh_card_is_sent():
    tg = goals_tg()
    link = {"type": "text_link", "offset": 15, "length": 13, "url": f"https://os.example/app/goals/{BOOKS}"}
    prompt = bot_message("🎯 Set progress\nRead 20 books · now 12 of 20 books", message_id=900, entities=[link])
    await tg.send("16", reply_to=prompt)
    tg.api.goal_set.assert_awaited_once_with(BOOKS, 16)
    sent = tg.session.last("SendMessage")
    assert sent.text == g.goals_text(LOGGED)
    assert not tg.session.of("EditMessageText")


async def test_a_card_that_cannot_be_redrawn_gets_a_fresh_one():
    tg = goals_tg()
    await tg.press(f"gl:s:{BOOKS}", message=bot_message("🎯 Goals 2026", message_id=50))
    tg.session.fail["EditMessageText"] = TelegramBadRequest(method=EditMessageText(text="x"), message="Bad Request: message to edit not found")
    await tg.send("16", reply_to=bot_message("🎯 Set progress\nRead 20 books", message_id=1000))
    assert tg.session.last("SendMessage").text == g.goals_text(LOGGED)


async def test_set_answers_that_are_not_numbers_or_for_unknown_goals():
    tg = goals_tg()
    await tg.send("twelve", reply_to=bot_message("🎯 Set progress\nRead 20 books", message_id=900, entities=[
        {"type": "text_link", "offset": 15, "length": 13, "url": f"https://os.example/app/goals/{BOOKS}"}
    ]))
    assert "Send a number" in tg.session.last("SendMessage").text
    await tg.send("12", reply_to=bot_message("🎯 Set progress\nRead 20 books", message_id=901))
    assert "I don't know which goal" in tg.session.last("SendMessage").text
    tg.api.goal_set.assert_not_awaited()
    tg.api.capture.assert_not_awaited()


async def test_set_on_a_goal_that_is_no_longer_active():
    tg = goals_tg()
    await tg.press("gl:s:33333333-3333-4333-8333-333333333333")
    assert tg.toast().text == "That goal isn't active any more."
    assert not [m for m in tg.session.of("SendMessage") if isinstance(m.reply_markup, ForceReply)]


def test_parse_value():
    assert g.parse_value("12") == 12
    assert g.parse_value(" 12.5 ") == 12.5
    assert g.parse_value("1 250") == 1250
    assert g.parse_value("-3") is None
    assert g.parse_value("12 books") is None
    assert g.parse_value("") is None


# --- the line in the brief and the weekly review -------------------------------------------

SUMMARY = {
    "active": 4,
    "onTrack": 2,
    "behind": [{"title": "Ship the site", "percent": 13}, {"title": "Read 20 books", "percent": 60}],
    "behindCount": 3,
    "url": "https://os.example/app/goals",
}


def test_goals_line():
    assert g.goals_line(SUMMARY) == ["", "🎯 <b>Goals</b> · 2 of 4 on track · behind: Ship the site 13 %, Read 20 books 60 % +1"]
    assert g.goals_line({**SUMMARY, "onTrack": 0, "behind": [], "behindCount": 0}) == ["", "🎯 <b>Goals</b> · 4 active"]
    assert g.goals_line(None) == []


def test_brief_and_weekly_show_the_line():
    brief = {"label": "Wednesday 25 Nov", "clear": True, "goals": SUMMARY}
    assert "🎯 <b>Goals</b> · 2 of 4 on track" in brief_text(brief)
    assert "🎯" not in brief_text({**brief, "goals": None})
    week = {
        "week": {"label": "16–22 Nov", "key": "2026-11-16"},
        "nextWeek": {"label": "23–29 Nov"},
        "today": "2026-11-22",
        "goals": SUMMARY,
    }
    assert "🎯 <b>Goals</b> · 2 of 4 on track" in weekly_text(week)
