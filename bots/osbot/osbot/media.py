"""Books & films: the /reading card (alias /media).

/reading lists the books, films and series in progress, with this year's
tally ("2026: 14 books, 31 films"). A book gets Page… (a ForceReply prompt for
the page you're on, "150" or "150/600"), a series +1 ep, and every item
✓ Done, which asks for a rating (1–5 stars, or Skip) before marking it done
today. Everything goes through the media module's own actions on the web app,
and the card redraws in place. The Page… prompt links to the item in the app,
so the answer finds its item after a restart too (an in-memory note is the
fallback where the app URL can't be a link, e.g. in development).
"""

from __future__ import annotations

import html
import re
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .goals import GoalPrompts, bar
from .keyboards import linkable, url_button


class MediaCb(CallbackData, prefix="md"):
    """g = Page… prompt | e = +1 episode | d = Done (pick a rating) | s = done with `n` stars (0 = none)
    | b = back to the card | r = refresh."""

    action: str
    id: str = ""
    n: int = 0


class MediaPrompts(GoalPrompts):
    """Recent Page… prompts by (chat, prompt message): (item id, card message id). In memory, the last few only."""


MAX_STARS = 5
PAGE_TITLE = "📖 Set page"
PAGE_PLACEHOLDER = "A page, e.g. 150 or 150/600"
MEDIA_LINK = re.compile(r"/app/media/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", re.IGNORECASE)
PAGE = re.compile(r"(?:p\.?\s*)?(\d{1,6})(?:\s*(?:/|of)\s*(\d{1,6}))?", re.IGNORECASE)


def stars(rating: int | None) -> str:
    """★★★★☆ for 4; "" when unrated."""
    if not rating:
        return ""
    n = max(0, min(MAX_STARS, int(rating)))
    return "★" * n + "☆" * (MAX_STARS - n)


def _item_lines(n: int, item: dict[str, Any]) -> list[str]:
    head = f"<b>{n}.</b> {item.get('emoji') or '📖'} {esc(truncate(item.get('title') or '', 80))}"
    if item.get("creator"):
        head += f" · <i>{esc(truncate(item['creator'], 60))}</i>"
    label = item.get("label") or ""
    percent = item.get("percent")
    if percent is not None:
        return [head, f"<code>{bar(int(percent))}</code> {esc(label)}"]
    return [head, esc(label)] if label else [head]


def media_text(data: dict[str, Any]) -> str:
    """📚 Reading & watching · 2026: 14 books, then each item with its progress."""
    lines = ["📚 <b>Reading & watching</b>" + (f" · {esc(data['year'])}" if data.get("year") else "")]
    items = data.get("items") or []
    if not items:
        lines.append("<i>Nothing in progress. Start something in the app, or send me a title and save it as a book or film.</i>")
        return "\n".join(lines)
    for n, item in enumerate(items, start=1):
        lines += ["", *_item_lines(n, item)]
    total = int(data.get("total") or len(items))
    if total > len(items):
        lines += ["", f"<i>+{total - len(items)} more in the app</i>"]
    lines += ["", "<i>Page… logs where you are; ✓ Done asks for a rating.</i>"]
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def media_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup:
    rows: list[list[InlineKeyboardButton]] = []
    for n, item in enumerate(data.get("items") or [], start=1):
        if not item.get("id"):
            continue
        row: list[InlineKeyboardButton] = []
        if item.get("kind") == "book":
            row.append(_button(f"{n} · Page…", MediaCb(action="g", id=item["id"])))
        elif item.get("kind") == "series":
            row.append(_button(f"{n} · +1 ep", MediaCb(action="e", id=item["id"])))
        row.append(_button(f"{n} · ✓ Done", MediaCb(action="d", id=item["id"])))
        rows.append(row)
    last = [b for b in [url_button("↗ Open", data.get("url"))] if b]
    last.append(_button("🔄 Refresh", MediaCb(action="r")))
    rows.append(last)
    return InlineKeyboardMarkup(inline_keyboard=rows)


# --- ✓ Done: the rating step ----------------------------------------------------------


def rate_text(item: dict[str, Any]) -> str:
    return f"✓ <b>{esc(truncate(item.get('title') or 'Done', 120))}</b>\nHow was it? Pick the stars, or Skip."


def rate_keyboard(item_id: str) -> InlineKeyboardMarkup:
    stars_row = [_button("★" * n, MediaCb(action="s", id=item_id, n=n)) for n in range(1, MAX_STARS + 1)]
    return InlineKeyboardMarkup(
        inline_keyboard=[
            stars_row[:3],
            stars_row[3:],
            [_button("Skip", MediaCb(action="s", id=item_id, n=0)), _button("← Back", MediaCb(action="b"))],
        ]
    )


def done_toast(item: dict[str, Any]) -> str:
    rated = stars(item.get("rating"))
    return truncate(f"✓ {item.get('title') or 'Done'}" + (f" · {rated}" if rated else ""), 200)


def progress_toast(item: dict[str, Any]) -> str:
    return truncate(f"{item.get('emoji') or '📖'} {item.get('title') or ''} · {item.get('label') or ''}".rstrip(" ·"), 200)


def progress_text(item: dict[str, Any]) -> str:
    """The reply to a Page… answer when the card redrew in place: 📖 <b>Dune</b> · p. 150 of 600 · 25 %."""
    title = esc(truncate(item.get("title") or "", 120))
    return f"{item.get('emoji') or '📖'} <b>{title}</b> · {esc(item.get('label') or '')}".rstrip(" ·")


# --- Page… ----------------------------------------------------------------------------


def page_prompt(item: dict[str, Any]) -> str:
    """The ForceReply prompt; the title links to the item, which is how the answer finds it."""
    title = esc(truncate(item.get("title") or "", 120))
    url = item.get("url")
    named = f'<a href="{html.escape(url or "")}">{title}</a>' if linkable(url) else f"<b>{title}</b>"
    now = f" · now {esc(item['label'])}" if item.get("label") else ""
    return f"<b>{PAGE_TITLE}</b>\n{named}{now}\n<i>Send the page you're on, e.g. 150 or 150/600.</i>"


def is_page_prompt(text: str | None) -> bool:
    return (text or "").split("\n", 1)[0].strip() == PAGE_TITLE


def item_from_prompt(prompt: Any) -> str | None:
    """The item id in the prompt's link, if Telegram kept it."""
    for entity in getattr(prompt, "entities", None) or []:
        match = MEDIA_LINK.search(getattr(entity, "url", None) or "")
        if match:
            return match.group(1).lower()
    return None


def parse_page(text: str | None) -> tuple[int, int | None] | None:
    """"150" → (150, None), "150/600" or "150 of 600" → (150, 600); None for anything else."""
    match = PAGE.fullmatch((text or "").strip())
    if not match:
        return None
    page = int(match.group(1))
    total = int(match.group(2)) if match.group(2) else None
    if page > 100_000 or (total is not None and not 1 <= total <= 100_000):
        return None
    return page, total
