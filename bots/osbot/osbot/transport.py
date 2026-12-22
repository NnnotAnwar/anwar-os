"""Prague departures: /bus (alias /tram) and the morning brief's departures line.

The web app owns everything (src/modules/transport): the saved stops, Golemio
(PID's real-time data, behind its own cache and timeout) and the lines, which
arrive ready as "🚋 22 Bílá Hora · 4 min (+1)". The bot only lays them out:

  /bus             the saved stops (one board each, a button per stop), or one
                   fuller board when there is a single stop
  /bus <name>      any stop by name: its board when the name is clear, else a
                   button per match
  🔄 Refresh       asks again and edits the message in place

Departures are owner-only cards: never in inline mode (inline.py).
"""

from __future__ import annotations

from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, plural, truncate
from .keyboards import url_button

TITLE_CHARS = 40
NOTICE_CHARS = 200
PER_ROW = 2

OFF = "🚏 <b>Departures are off</b>\nAdd GOLEMIO_API_KEY on the web app (docs/DEPLOY.md, “Prague departures”)."
UNAVAILABLE = "⚠️ <b>Golemio isn't answering</b>\nTry again in a minute."
MAX_QUERY = 60
TOO_LONG = f"✋ <b>That's too long for a stop name</b>\nUp to {MAX_QUERY} characters."


class TransportCb(CallbackData, prefix="tr"):
    """a = every saved stop; s = saved stop `id`; p = a stop found by name, by its platform `id`."""

    action: str
    id: str = ""


def _board_lines(board: dict[str, Any], *, heading: bool) -> list[str]:
    lines: list[str] = []
    title = esc(truncate(str(board.get("title") or ""), TITLE_CHARS))
    subtitle = str(board.get("subtitle") or "")
    if heading:
        lines.append(f"<b>{title}</b>" + (f" · <i>{esc(truncate(subtitle, 60))}</i>" if subtitle else ""))
    if board.get("unavailable"):
        lines.append("<i>Unavailable right now.</i>")
        return lines
    departures = board.get("departures") or []
    if not departures:
        lines.append("<i>Nothing in the next two hours.</i>")
    lines += [esc(d.get("text") or "") for d in departures]
    for notice in board.get("notices") or []:
        lines.append(f"⚠️ <i>{esc(truncate(str(notice), NOTICE_CHARS))}</i>")
    return lines


def departures_text(data: dict[str, Any]) -> str:
    """The /bus message for any answer of GET transport."""
    kind = data.get("kind")
    if kind == "none":
        return "🚏 <b>No saved stops yet</b>\nAdd the stops you use in the app, or look one up: <code>/bus Anděl</code>."
    if kind == "matches":
        query = esc(truncate(str(data.get("query") or ""), 40))
        matches = data.get("matches") or []
        if not matches:
            return f"🚏 <b>No stop called “{query}”</b>\n<i>Check the spelling, or try part of the name.</i>"
        return f"🚏 <b>{query}</b> · {plural(len(matches), 'stop')}\nWhich one?"
    boards = data.get("boards") or []
    time = esc(data.get("time") or "")
    if data.get("view") == "all":
        lines = [f"🚏 <b>Departures</b> · {time}"]
        for board in boards:
            lines += ["", *_board_lines(board, heading=True)]
        return "\n".join(lines)
    board = boards[0] if boards else {}
    title = esc(truncate(str(board.get("title") or "Departures"), TITLE_CHARS))
    lines = [f"🚏 <b>{title}</b> · {time}"]
    if board.get("subtitle"):
        lines.append(f"<i>{esc(truncate(str(board['subtitle']), 80))}</i>")
    lines += ["", *_board_lines(board, heading=False)]
    return "\n".join(lines)


def _button(text: str, action: str, id_: str = "") -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=TransportCb(action=action, id=id_).pack())


def departures_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup | None:
    """A button per saved stop (or per match), ⬅ All stops, 🔄 Refresh and ↗ Open."""
    kind = data.get("kind")
    url = data.get("url")
    rows: list[list[InlineKeyboardButton]] = []
    if kind == "none":
        add = url_button("↗ Add a stop", f"{url}#add" if url else None)
        return InlineKeyboardMarkup(inline_keyboard=[[add]]) if add else None
    if kind == "matches":
        picks = [
            _button(truncate(" · ".join(x for x in (str(m.get("name") or ""), str(m.get("detail") or "")) if x), 40), "p", str(m["platform"]))
            for m in data.get("matches") or []
            if m.get("platform")
        ]
        rows = [[b] for b in picks]
        return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None
    view = data.get("view")
    stops = data.get("stops") or []
    boards = data.get("boards") or []
    if view == "all":
        picks = [_button(f"🚏 {truncate(str(s.get('title') or ''), 24)}", "s", str(s["id"])) for s in stops if s.get("id")]
        rows += [picks[i : i + PER_ROW] for i in range(0, len(picks), PER_ROW)]
        refresh = _button("🔄 Refresh", "a")
    elif view == "lookup":
        platform = str((boards[0] if boards else {}).get("platform") or "")
        refresh = _button("🔄 Refresh", "p", platform) if platform else None
    else:
        stop_id = str((boards[0] if boards else {}).get("id") or "")
        if len(stops) > 1:
            rows.append([_button("⬅ All stops", "a")])
        refresh = _button("🔄 Refresh", "s", stop_id) if stop_id else None
    last = [b for b in [refresh, url_button("↗ Open", url) if view != "lookup" else None] if b]
    if last:
        rows.append(last)
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


# --- the morning brief ----------------------------------------------------------------------


def _when(when: str) -> str:
    """"4 min" → "in 4 min", "09:05" → "at 09:05", "now" stays."""
    if when == "now":
        return "now"
    if ":" in when:
        return f"at {when}"
    return f"in {when}"


def transport_brief_lines(transport: dict[str, Any] | None) -> list[str]:
    """🚏 <b>Home → work</b>: 🚋 22 in 4 min (+1) · 🚋 12 in 7 min, under the weather. Nothing without departures."""
    if not transport or not transport.get("departures"):
        return []
    parts = []
    for d in transport["departures"]:
        part = f"{esc(d.get('emoji') or '🚏')} {esc(d.get('line') or '')} {_when(str(d.get('when') or ''))}"
        if d.get("delay"):
            part += f" ({esc(d['delay'])})"
        parts.append(part)
    return [f"🚏 <b>{esc(truncate(str(transport.get('title') or ''), TITLE_CHARS))}</b>: {' · '.join(parts)}"]
