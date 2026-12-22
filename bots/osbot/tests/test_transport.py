"""Prague departures: /bus and /tram, the stop buttons, 🔄 Refresh and the brief's line."""

from __future__ import annotations

from unittest.mock import AsyncMock

from osbot import texts
from osbot.api import ApiError, ApiUnreachable
from osbot.app import COMMANDS
from osbot.brief import brief_text
from osbot.transport import TransportCb, departures_keyboard, departures_text, transport_brief_lines

from .conftest import Tg, bot_message, buttons, fake_api

S1 = "77777777-7777-4777-8777-777777777777"
S2 = "88888888-8888-4888-8888-888888888888"
URL = "https://os.example/app/transport"


def dep(text: str, line: str = "22", when: str = "4 min", delay: str | None = None) -> dict:
    return {"line": line, "mode": "tram", "emoji": "🚋", "headsign": "Bílá Hora", "platform": "A", "at": "2026-12-22T07:04:00.000Z", "when": when, "delay": delay, "text": text}


HOME = {
    "id": S1,
    "platform": None,
    "title": "Home → work",
    "subtitle": "Malostranská · Platform A",
    "departures": [dep("🚋 22 Bílá Hora · 4 min (+1)", delay="+1"), dep("🚋 12 Sídliště Barrandov · 7 min", line="12")],
    "notices": ["Line 12 <diverted>"],
    "fetchedAt": "2026-12-22T07:00:00.000Z",
    "unavailable": False,
}
ANDEL = {**HOME, "id": S2, "title": "Anděl", "subtitle": "", "departures": [dep("🚇 B Zličín · 2 min", line="B")], "notices": []}
STOPS = [{"id": S1, "title": "Home → work"}, {"id": S2, "title": "Anděl"}]
ALL = {"kind": "boards", "view": "all", "boards": [HOME, ANDEL], "stops": STOPS, "time": "08:04", "url": URL}
ONE = {"kind": "boards", "view": "stop", "boards": [HOME], "stops": STOPS, "time": "08:05", "url": URL}
LOOKUP = {
    "kind": "boards",
    "view": "lookup",
    "boards": [{**ANDEL, "id": None, "platform": "U1040Z101P", "subtitle": "Prague · Platforms 1, 2, E"}],
    "stops": STOPS,
    "time": "08:06",
    "url": URL,
}
MATCHES = {
    "kind": "matches",
    "query": "nadrazi",
    "matches": [{"platform": "U2861Z1P", "name": "Nádraží", "detail": "Zone 2"}, {"platform": "U2862Z1P", "name": "Nádraží", "detail": "Zone 3"}],
    "url": URL,
}


# --- texts and keyboards -------------------------------------------------------------------------


def test_the_overview_shows_each_stop_with_its_lines_and_notices():
    text = departures_text(ALL)
    assert text.startswith("🚏 <b>Departures</b> · 08:04")
    assert "<b>Home → work</b> · <i>Malostranská · Platform A</i>" in text
    assert "🚋 22 Bílá Hora · 4 min (+1)\n🚋 12 Sídliště Barrandov · 7 min" in text
    assert "⚠️ <i>Line 12 &lt;diverted&gt;</i>" in text
    assert "<b>Anděl</b>\n🚇 B Zličín · 2 min" in text
    assert buttons(departures_keyboard(ALL)) == [
        ("🚏 Home → work", f"tr:s:{S1}"),
        ("🚏 Anděl", f"tr:s:{S2}"),
        ("🔄 Refresh", "tr:a:"),
        ("↗ Open", URL),
    ]


def test_one_stop_has_its_own_heading_a_way_back_and_refresh():
    text = departures_text(ONE)
    assert text.startswith("🚏 <b>Home → work</b> · 08:05\n<i>Malostranská · Platform A</i>\n\n🚋 22")
    assert buttons(departures_keyboard(ONE)) == [("⬅ All stops", "tr:a:"), ("🔄 Refresh", f"tr:s:{S1}"), ("↗ Open", URL)]
    single = {**ONE, "stops": STOPS[:1]}
    assert buttons(departures_keyboard(single)) == [("🔄 Refresh", f"tr:s:{S1}"), ("↗ Open", URL)]


def test_a_looked_up_stop_refreshes_by_its_platform():
    assert departures_text(LOOKUP).startswith("🚏 <b>Anděl</b> · 08:06\n<i>Prague · Platforms 1, 2, E</i>")
    assert buttons(departures_keyboard(LOOKUP)) == [("🔄 Refresh", "tr:p:U1040Z101P")]


def test_empty_and_unavailable_boards_say_so():
    quiet = {**ONE, "boards": [{**HOME, "departures": [], "notices": []}]}
    assert "<i>Nothing in the next two hours.</i>" in departures_text(quiet)
    down = {**ONE, "boards": [{**HOME, "unavailable": True, "departures": []}]}
    assert "<i>Unavailable right now.</i>" in departures_text(down)


def test_matches_become_buttons_and_no_match_says_so():
    assert departures_text(MATCHES) == "🚏 <b>nadrazi</b> · 2 stops\nWhich one?"
    assert buttons(departures_keyboard(MATCHES)) == [("Nádraží · Zone 2", "tr:p:U2861Z1P"), ("Nádraží · Zone 3", "tr:p:U2862Z1P")]
    none = {**MATCHES, "matches": []}
    assert departures_text(none).startswith("🚏 <b>No stop called “nadrazi”</b>")
    assert departures_keyboard(none) is None


def test_without_saved_stops_it_points_to_the_app():
    data = {"kind": "none", "url": URL}
    assert departures_text(data).startswith("🚏 <b>No saved stops yet</b>")
    assert buttons(departures_keyboard(data)) == [("↗ Add a stop", f"{URL}#add")]


def test_callback_data_fits_telegram():
    assert len(TransportCb(action="s", id=S1).pack().encode()) <= 64
    assert TransportCb.unpack("tr:a:").id == ""


# --- the command and the buttons -------------------------------------------------------------------


async def test_slash_bus_shows_the_saved_stops_and_slash_tram_is_the_same():
    tg = Tg(fake_api(transport=AsyncMock(return_value=ALL)))
    await tg.send("/bus")
    tg.api.transport.assert_awaited_once_with(query=None)
    sent = tg.session.last("SendMessage")
    assert sent.text.startswith("🚏 <b>Departures</b>")
    assert ("🔄 Refresh", "tr:a:") in buttons(sent.reply_markup)
    await tg.send("/tram")
    assert tg.api.transport.await_count == 2


async def test_slash_bus_with_a_name_looks_the_stop_up():
    tg = Tg(fake_api(transport=AsyncMock(return_value=MATCHES)))
    await tg.send("/bus  nadrazi ")
    tg.api.transport.assert_awaited_once_with(query="nadrazi")
    assert tg.session.last("SendMessage").text.endswith("Which one?")


async def test_a_too_long_name_is_refused_without_asking():
    tg = Tg(fake_api(transport=AsyncMock()))
    await tg.send("/bus " + "x" * 61)
    tg.api.transport.assert_not_awaited()
    assert "too long" in tg.session.last("SendMessage").text


async def test_slash_bus_explains_when_departures_are_off_or_golemio_is_down():
    tg = Tg(fake_api(transport=AsyncMock(side_effect=ApiError(503, "transport_disabled", "Departures are off"))))
    await tg.send("/bus")
    assert "GOLEMIO_API_KEY" in tg.session.last("SendMessage").text
    tg.api.transport.side_effect = ApiError(502, "transport_unavailable", "Golemio isn't answering")
    await tg.send("/bus andel")
    assert tg.session.last("SendMessage").text.startswith("⚠️ <b>Golemio isn't answering</b>")
    tg.api.transport.side_effect = ApiUnreachable("down")
    await tg.send("/bus")
    assert "anwar.os isn't answering" in tg.session.last("SendMessage").text


async def test_buttons_redraw_the_message_in_place():
    tg = Tg(fake_api(transport=AsyncMock(return_value=ONE)))
    card = bot_message("🚏 Departures")
    await tg.press(f"tr:s:{S1}", message=card)
    tg.api.transport.assert_awaited_once_with(stop=S1)
    edited = tg.session.last("EditMessageText")
    assert edited.text.startswith("🚏 <b>Home → work</b> · 08:05")
    assert tg.toast().text == "Updated 08:05"
    tg.api.transport.return_value = LOOKUP
    await tg.press("tr:p:U1040Z101P", message=card)
    assert tg.api.transport.await_args.kwargs == {"platform": "U1040Z101P"}
    tg.api.transport.return_value = ALL
    await tg.press("tr:a:", message=card)
    assert tg.api.transport.await_args.kwargs == {}


async def test_a_button_shows_why_it_failed():
    tg = Tg(fake_api(transport=AsyncMock(side_effect=ApiError(404, "gone", "That stop isn't saved any more."))))
    await tg.press(f"tr:s:{S1}")
    assert tg.toast().text == "🗑 Not there any more. That stop isn't saved any more."
    tg.api.transport.side_effect = ApiError(503, "transport_disabled", "off")
    await tg.press("tr:a:")
    assert tg.toast().text.startswith("🚏 Departures are off. Add GOLEMIO_API_KEY")
    assert not tg.session.of("EditMessageText")


async def test_an_unknown_or_empty_button_is_stale():
    tg = Tg(fake_api(transport=AsyncMock()))
    await tg.press("tr:zz:x")
    await tg.press("tr:s:")
    tg.api.transport.assert_not_awaited()
    assert tg.toast().text == texts.STALE


# --- the brief, help and the menu -------------------------------------------------------------------


BRIEF_TRANSPORT = {
    "title": "Home → work",
    "departures": [
        {"line": "22", "emoji": "🚋", "when": "4 min", "delay": "+1"},
        {"line": "12", "emoji": "🚋", "when": "now", "delay": None},
        {"line": "B", "emoji": "🚇", "when": "09:05", "delay": None},
    ],
}


def test_the_brief_line_lists_the_next_departures():
    assert transport_brief_lines(BRIEF_TRANSPORT) == ["🚏 <b>Home → work</b>: 🚋 22 in 4 min (+1) · 🚋 12 now · 🚇 B at 09:05"]
    assert transport_brief_lines(None) == []
    assert transport_brief_lines({"title": "x", "departures": []}) == []


def test_the_brief_shows_departures_under_the_weather():
    data = {
        "label": "Tuesday 22 Dec",
        "weather": {"emoji": "🌧", "high": 4, "low": -1, "spell": None},
        "transport": BRIEF_TRANSPORT,
        "clear": True,
    }
    lines = brief_text(data).split("\n")
    assert lines[1].startswith("🌧 4° / −1°")
    assert lines[2].startswith("🚏 <b>Home → work</b>: 🚋 22 in 4 min (+1)")


def test_help_and_the_command_menu_know_about_bus():
    assert "/bus" in texts.HELP and "/tram" in texts.HELP
    assert "bus" in [c.command for c in COMMANDS]
