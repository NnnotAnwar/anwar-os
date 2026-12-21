"""/find: the app's global search as one card.

Up to 8 results across modules, best match first, each a numbered line with the
module's icon, the title and one fact (a date, a list, an amount); the numbers
below are link buttons that open the item in the app. Nothing is kept: the
results are in the card.
"""

from __future__ import annotations

from typing import Any

from aiogram.types import ForceReply, InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import url_button

PROMPT_TITLE = "🔎 Find"
PROMPT = f"<b>{PROMPT_TITLE}</b>\nWhat are you looking for? Notes, tasks, links, files, ideas…"
PLACEHOLDER = "Search anwar.os…"
PER_ROW = 4

MODULE_ICONS = {
    "inbox": "📥",
    "tasks": "✅",
    "notes": "📝",
    "links": "🔗",
    "ideas": "💡",
    "files": "📁",
    "calendar": "📅",
    "goals": "🎯",
    "habits": "🌱",
    "journal": "📓",
    "projects": "🗂",
    "budget": "💸",
    "documents": "🪪",
    "people": "👤",
    "feedback": "💬",
    "cv": "📄",
}


def icon(module: str) -> str:
    return MODULE_ICONS.get(module, "🔹")


def prompt_reply() -> ForceReply:
    return ForceReply(force_reply=True, input_field_placeholder=PLACEHOLDER)


def is_prompt(text: str | None) -> bool:
    return (text or "").split("\n", 1)[0].strip() == PROMPT_TITLE


def find_text(data: dict[str, Any], asked: str) -> str:
    """🔎 coffee, then the numbered results (or "nothing found")."""
    query = esc(truncate(str(data.get("query") or asked), 80))
    items = data.get("items") or []
    failed = data.get("failed") or []
    if not items:
        lines = [f"🔎 <b>Nothing found</b> for “{query}”", "<i>Try fewer or other words.</i>"]
    else:
        lines = [f"🔎 <b>{query}</b>", ""]
        for n, item in enumerate(items, start=1):
            row = f"<b>{n}.</b> {icon(str(item.get('module') or ''))} {esc(truncate(str(item.get('title') or 'Untitled'), 70))}"
            if item.get("meta"):
                row += f" · <i>{esc(truncate(str(item['meta']), 30))}</i>"
            lines.append(row)
        if data.get("more"):
            lines += ["", "<i>More in the app's search (⌘K).</i>"]
    if failed:
        lines += ["", f"<i>⚠️ Not searched this time: {esc(', '.join(failed))}</i>"]
    return "\n".join(lines)


def find_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup | None:
    """↗ 1 … ↗ 8, each opening its result in the app (where the URL can be a button)."""
    buttons: list[InlineKeyboardButton] = [
        b for n, item in enumerate(data.get("items") or [], start=1) if (b := url_button(f"↗ {n}", item.get("url")))
    ]
    rows = [buttons[i : i + PER_ROW] for i in range(0, len(buttons), PER_ROW)]
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None
