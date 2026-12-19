"""Goals: the /goals card and the goals line of the morning brief and the weekly review.

/goals lists this year's active goals with a progress bar each. A goal that
counts a number (12 of 20 books) gets two buttons: +1, and Set… (a ForceReply
prompt for the new number). Both log through the goals module's own actions on
the web app, and the card redraws in place. Buttons carry the goal id; the
Set… prompt links to the goal in the app, so the answer finds its goal after a
restart too (an in-memory note is the fallback where the app URL can't be a
link, e.g. in development).
"""

from __future__ import annotations

import html
import re
from collections import OrderedDict
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import linkable, url_button


class GoalCb(CallbackData, prefix="gl"):
    """p = +1 on goal `id` | s = Set… (prompt for the number) | r = refresh the card."""

    action: str
    id: str = ""


BAR_CELLS = 10
PACE = {"ahead": "🟢 ahead", "on-track": "🟢 on track", "behind": "🟠 behind"}
SET_TITLE = "🎯 Set progress"
SET_PLACEHOLDER = "A number, e.g. 12"
GOAL_LINK = re.compile(r"/app/goals/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})", re.IGNORECASE)
NUMBER = re.compile(r"\d+(?:[.,]\d+)?")


def bar(percent: int | None) -> str:
    """▰▰▰▰▰▰▱▱▱▱ for 60 %."""
    filled = round(max(0, min(100, percent or 0)) / 100 * BAR_CELLS)
    return "▰" * filled + "▱" * (BAR_CELLS - filled)


def _goal_lines(n: int, goal: dict[str, Any]) -> list[str]:
    head = f"<b>{n}.</b> {esc(truncate(goal['title'], 80))}"
    percent = goal.get("percent")
    if percent is None:
        return [head, f"<i>{esc(goal.get('label') or 'No measure yet')}</i>"]
    parts = [esc(goal.get("label") or ""), f"{int(percent)} %"]
    if goal.get("pace") in PACE:
        parts.append(PACE[goal["pace"]])
    return [head, f"<code>{bar(int(percent))}</code> " + " · ".join(p for p in parts if p)]


def goals_text(data: dict[str, Any]) -> str:
    """🎯 Goals 2026 · 97 % of the year gone, then each goal with its bar."""
    lines = [f"🎯 <b>Goals {int(data['year'])}</b> · {int(data.get('yearPercent') or 0)} % of the year gone"]
    goals = data.get("goals") or []
    if not goals:
        lines.append("<i>No active goals this year. Set some in the app.</i>")
        return "\n".join(lines)
    for n, goal in enumerate(goals, start=1):
        lines += ["", *_goal_lines(n, goal)]
    total = int(data.get("total") or len(goals))
    if total > len(goals):
        lines += ["", f"<i>+{total - len(goals)} more in the app</i>"]
    if any(goal.get("measurable") for goal in goals):
        lines += ["", "<i>+1 or Set… logs progress on that goal.</i>"]
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def goals_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup:
    rows = [
        [_button(f"{n} · +1", GoalCb(action="p", id=goal["id"])), _button(f"{n} · Set…", GoalCb(action="s", id=goal["id"]))]
        for n, goal in enumerate(data.get("goals") or [], start=1)
        if goal.get("measurable") and goal.get("id")
    ]
    last = [b for b in [url_button("↗ Open", data.get("url"))] if b]
    last.append(_button("🔄 Refresh", GoalCb(action="r")))
    rows.append(last)
    return InlineKeyboardMarkup(inline_keyboard=rows)


def logged_toast(goal: dict[str, Any]) -> str:
    return truncate(f"🎯 {goal.get('title') or 'Goal'} · {goal.get('label') or ''}".rstrip(" ·"), 200)


def logged_text(goal: dict[str, Any]) -> str:
    return f"🎯 <b>{esc(truncate(goal.get('title') or 'Goal', 120))}</b> · {esc(goal.get('label') or '')}".rstrip(" ·")


# --- Set… --------------------------------------------------------------------------


def set_prompt(goal: dict[str, Any]) -> str:
    """The ForceReply prompt; the title links to the goal, which is how the answer finds it."""
    title = esc(truncate(goal["title"], 120))
    url = goal.get("url")
    named = f'<a href="{html.escape(url or "")}">{title}</a>' if linkable(url) else f"<b>{title}</b>"
    return f"<b>{SET_TITLE}</b>\n{named} · now {esc(goal.get('label') or '')}\n<i>Send the new number.</i>"


def is_set_prompt(text: str | None) -> bool:
    return (text or "").split("\n", 1)[0].strip() == SET_TITLE


def goal_from_prompt(prompt: Any) -> str | None:
    """The goal id in the prompt's link, if Telegram kept it."""
    for entity in getattr(prompt, "entities", None) or []:
        match = GOAL_LINK.search(getattr(entity, "url", None) or "")
        if match:
            return match.group(1).lower()
    return None


def parse_value(text: str | None) -> float | int | None:
    """"12" → 12, "12,5" → 12.5; None for anything that isn't a plain number."""
    raw = (text or "").strip().replace(" ", "").replace(" ", "")
    if not NUMBER.fullmatch(raw):
        return None
    value = float(raw.replace(",", "."))
    if value > 1_000_000_000:
        return None
    return int(value) if value.is_integer() else value


class GoalPrompts:
    """Recent Set… prompts by (chat, prompt message): (goal id, card message id). In memory, the last few only."""

    KEEP = 50

    def __init__(self) -> None:
        self._items: OrderedDict[tuple[int, int], tuple[str, int | None]] = OrderedDict()

    def remember(self, chat_id: int, prompt_id: int, goal_id: str, card_id: int | None) -> None:
        self._items[(chat_id, prompt_id)] = (goal_id, card_id)
        while len(self._items) > self.KEEP:
            self._items.popitem(last=False)

    def get(self, chat_id: int, prompt_id: int) -> tuple[str, int | None] | None:
        return self._items.get((chat_id, prompt_id))

    def __len__(self) -> int:
        return len(self._items)


# --- the brief's and the weekly review's line ----------------------------------------------


def goals_line(summary: dict[str, Any] | None) -> list[str]:
    """["", "🎯 Goals · 2 of 4 on track · behind: Read 20 books"], or [] without goals."""
    if not summary or not summary.get("active"):
        return []
    active = int(summary["active"])
    on_track = int(summary.get("onTrack") or 0)
    behind = summary.get("behind") or []
    if not on_track and not behind:
        return ["", f"🎯 <b>Goals</b> · {active} active"]
    line = f"🎯 <b>Goals</b> · {on_track} of {active} on track"
    if behind:
        names = ", ".join(f"{esc(truncate(g['title'], 40))} {int(g.get('percent') or 0)} %" for g in behind)
        more = int(summary.get("behindCount") or len(behind)) - len(behind)
        line += f" · behind: {names}" + (f" +{more}" if more > 0 else "")
    return ["", line]
