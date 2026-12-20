"""Inline mode: "@osbot coffee" in any chat lists anwar.os items; a tap sends one there.

The web app decides what may be shared and how (src/modules/osbot/lib/inline.ts):
links, published notes, public projects and the public pages as their URL (the
message gets a link preview), private notes, ideas and tasks as their plain
text. Documents, files, budget, journal, inbox, feedback and contacts are never
offered. Only the owner gets results (middleware.py); every answer is personal
and uncached, so Telegram never shows one person's results to another.
"""

from __future__ import annotations

from typing import Any

from aiogram.enums import ParseMode
from aiogram.types import (
    InlineQueryResultArticle,
    InlineQueryResultsButton,
    InputTextMessageContent,
    LinkPreviewOptions,
)

from .fmt import esc, truncate
from .texts import kind_emoji

# Telegram's limit for one message, counted in UTF-16 code units after the HTML is parsed.
MESSAGE_LIMIT = 4096
# The web API searches up to this many characters (SEARCH_MAX_QUERY in src/core/search-rank.ts).
MAX_QUERY = 100
RESULT_LIMIT = 20
TITLE_MAX = 200
# Every answer: never cached by Telegram, never shared between users.
CACHE_TIME = 0
START_PARAMETER = "inline"

TYPE_HINT = "🔎 Type to search anwar.os"
UNAVAILABLE = "⚠️ anwar.os isn't answering. Try again soon"


def _utf16(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def fit(text: str, budget: int) -> str:
    """`text` cut to `budget` UTF-16 units, with "…" when cut."""
    if _utf16(text) <= budget:
        return text
    used, end = 0, 0
    for end, char in enumerate(text):  # noqa: B007 - `end` is used after the loop
        used += 2 if ord(char) > 0xFFFF else 1
        if used > budget - 1:
            break
    return text[:end].rstrip() + "…"


def message_html(item: dict[str, Any]) -> tuple[str, str | None]:
    """The message a tap sends, as HTML, and the URL to preview (None: no preview)."""
    title = truncate(str(item.get("title") or "Untitled"), TITLE_MAX)
    url = item.get("url")
    if url:
        return f"<b>{esc(title)}</b>\n{esc(url)}", str(url)
    text = str(item.get("text") or "").strip()
    if not text:
        return f"<b>{esc(title)}</b>", None
    # Cut on the visible text (the tags don't count), leaving room for the title.
    room = MESSAGE_LIMIT - _utf16(title) - 2
    return f"<b>{esc(title)}</b>\n\n{esc(fit(text, room))}", None


def result(item: dict[str, Any]) -> InlineQueryResultArticle:
    html, preview = message_html(item)
    kind = str(item.get("kind") or "")
    return InlineQueryResultArticle(
        id=str(item.get("id"))[:64],
        title=f"{kind_emoji(kind)} {truncate(str(item.get('title') or 'Untitled'), 100)}",
        description=truncate(str(item.get("description") or ""), 120) or None,
        thumbnail_url=item.get("thumbnail") or None,
        input_message_content=InputTextMessageContent(
            message_text=html,
            parse_mode=ParseMode.HTML,
            link_preview_options=LinkPreviewOptions(is_disabled=False, url=preview) if preview else LinkPreviewOptions(is_disabled=True),
        ),
    )


def results(data: dict[str, Any]) -> list[InlineQueryResultArticle]:
    items = [i for i in (data.get("items") or []) if isinstance(i, dict) and i.get("id")]
    return [result(i) for i in items[:RESULT_LIMIT]]


def button(text: str) -> InlineQueryResultsButton:
    """Shown above the (empty) results; opens the chat with the bot."""
    return InlineQueryResultsButton(text=text, start_parameter=START_PARAMETER)
