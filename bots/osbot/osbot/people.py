"""People: birthday reminders, the Saturday "time to catch up" nudge and /people.

Birthdays: once a minute the bot asks the web app which birthday cards are due.
The web app owns the schedule (src/modules/people/lib/reminders.ts): at 10:00
in the owner's time zone three days before a birthday and on the day itself. A
3-day card the bot missed while it was down comes late, once, while the
birthday is still ahead; a birthday missed on the day is skipped, never
"happy birthday" a day late. Each card is sent, then acknowledged
(osbot_deliveries, kind "birthday").

The card: "🎂 Anna's birthday is in 3 days · Thu 24 Dec · turns 30", the open
gift ideas (a linked idea opens its shop page), ↗ Open and, on the day,
💬 Talked today, then 📱 Open People (the Mini App, https only; also under the
nudge and the /people overview).

The nudge: Saturdays from 11:00 (owner's time, until 3 hours later), once a
week and only when someone is past the cadence set on them: "👋 Time to catch
up" with who, since when, and a 💬 button per person that logs "Talked today".

/people <name> shows one person (birthday, last talk, how to reach them, gift
ideas, notes); several matches become buttons; /people alone lists the
birthdays of the next 30 days and who is overdue. People never reach inline
mode (inline.py): this module is owner-only cards.
"""

from __future__ import annotations

import asyncio
import html
import logging
import re
from dataclasses import dataclass
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, plural, truncate
from .keyboards import people_app_button, url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

NAME_CHARS = 40
GIFT_CHARS = 70
NOTES_CHARS = 400
PER_ROW = 2


class PeopleCb(CallbackData, prefix="pp"):
    """tk = talked today with `id`; op = show `id`'s card (from the matches list)."""

    action: str
    id: str


def link(url: str, text: str) -> str:
    """<a href="…">text</a>; `text` must already be escaped."""
    return f'<a href="{html.escape(url, quote=True)}">{text}</a>'


def first_name(name: str) -> str:
    return (name.split() or [name])[0]


def _talked_button(person_id: str, text: str = "💬 Talked today") -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=PeopleCb(action="tk", id=person_id).pack())


def gift_lines(gifts: list[dict[str, Any]], more: int = 0) -> list[str]:
    """• <a href>idea</a> · 1 200 CZK, one per gift idea (an idea without a link is plain text)."""
    lines = []
    for gift in gifts:
        idea = esc(truncate(str(gift.get("idea") or ""), GIFT_CHARS))
        url = gift.get("url")
        if url and str(url).startswith(("http://", "https://")):
            idea = link(str(url), idea)
        price = f" · {esc(gift['price'])}" if gift.get("price") else ""
        lines.append(f"• {idea}{price}")
    if more:
        lines.append(f"<i>+{more} more in the app</i>")
    return lines


# --- birthday cards ---------------------------------------------------------------------


def birthday_when(days_left: int) -> str:
    if days_left <= 0:
        return "today"
    if days_left == 1:
        return "tomorrow"
    return f"in {days_left} days"


def birthday_text(item: dict[str, Any]) -> str:
    """🎂 <b>Anna's birthday is in 3 days</b> · Thu 24 Dec · turns 30, then the gift ideas."""
    name = esc(truncate(str(item["name"]), NAME_CHARS))
    days = int(item.get("daysLeft") or 0)
    if days <= 0:
        head = f"🎂 <b>{name}'s birthday is today!</b>"
    else:
        head = f"🎂 <b>{name}'s birthday is {birthday_when(days)}</b> · {esc(item.get('dateLabel') or '')}"
    if item.get("age") is not None:
        head += f" · turns {int(item['age'])}"
    lines = [head]
    gifts = item.get("gifts") or []
    if gifts:
        lines += ["", "🎁 <b>Gift ideas</b>", *gift_lines(gifts, int(item.get("giftsMore") or 0))]
    elif days > 0:
        lines += ["", "<i>No gift ideas yet: add some in the app.</i>"]
    if item.get("late") and days > 0:
        lines.append("<i>Due earlier; I was offline then.</i>")
    return "\n".join(lines)


def birthday_keyboard(item: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup | None:
    row = [b for b in [url_button("↗ Open", item.get("url"))] if b]
    if int(item.get("daysLeft") or 0) <= 0:
        row.append(_talked_button(item["id"], f"💬 Wished {truncate(first_name(str(item['name'])), 16)}"))
    rows = [r for r in (row, [b for b in [people_app_button(app_url)] if b]) if r]
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


async def birthdays_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None, app_url: str | None = None) -> int:
    """Sends the due birthday cards, one per person, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every minute.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.birthdays_due()
    except Exception:
        log.warning("could not fetch due birthday reminders", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, birthday_text(item), birthday_keyboard(item, app_url))
        except Exception:
            log.warning("could not send a birthday reminder", exc_info=True, extra={"person_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_birthdays([key])
        except Exception:
            log.warning("could not ack a birthday reminder", exc_info=True, extra={"person_id": item.get("id")})
    return count


# --- the Saturday nudge -----------------------------------------------------------------


def nudge_text(data: dict[str, Any]) -> str:
    """👋 <b>Time to catch up</b> · 3 people, then one line each: name — last talk · cadence."""
    people = data.get("people") or []
    total = max(int(data.get("total") or 0), len(people))
    lines = [f"👋 <b>Time to catch up</b> · {plural(total, 'person', 'people')}", ""]
    for person in people:
        lines.append(
            f"• <b>{esc(truncate(str(person['name']), NAME_CHARS))}</b> · {esc(person.get('last') or '')} · <i>{esc(person.get('cadence') or '')}</i>"
        )
    if total > len(people):
        lines.append(f"<i>+{total - len(people)} more in the app</i>")
    lines += ["", "<i>Tap 💬 after you've talked: the reminder starts over.</i>"]
    return "\n".join(lines)


def _people_links(url: str | None, app_url: str | None) -> list[InlineKeyboardButton]:
    """↗ People (anwar.os) and 📱 Open People (the Mini App), whichever there are."""
    return [b for b in (url_button("↗ People", url), people_app_button(app_url)) if b]


def nudge_keyboard(data: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup:
    talked = [_talked_button(p["id"], f"💬 {truncate(first_name(str(p['name'])), 18)}") for p in data.get("people") or [] if p.get("id")]
    rows = [talked[i : i + PER_ROW] for i in range(0, len(talked), PER_ROW)]
    links = _people_links(data.get("url"), app_url)
    if links:
        rows.append(links)
    return InlineKeyboardMarkup(inline_keyboard=rows)


@dataclass
class NudgeMemory:
    """The week whose nudge went out last. In memory; the web app's ack survives restarts."""

    sent_week: str | None = None


async def nudge_once(bot: Any, api: Any, chat_id: int, memory: NudgeMemory | None = None, app_url: str | None = None) -> bool:
    """Sends the Saturday nudge when the web app says it is due, then acks it. True when sent."""
    memory = memory if memory is not None else NudgeMemory()
    try:
        data = await api.people_nudge_due()
    except Exception:
        log.warning("could not ask whether the people nudge is due", exc_info=True)
        return False
    week = data.get("week")
    if not data.get("due") or not data.get("people") or not week or memory.sent_week == week:
        return False
    try:
        await send_card(bot, chat_id, nudge_text(data), nudge_keyboard(data, app_url))
    except Exception:
        log.warning("could not send the people nudge", exc_info=True)
        return False
    memory.sent_week = week
    try:
        await api.ack_people_nudge(week)
    except Exception:
        log.warning("could not ack the people nudge", exc_info=True)
    return True


def people_tasks(bot: Any, api: Any, chat_id: int, app_url: str | None = None) -> list[asyncio.Task]:
    sent: set[str] = set()
    memory = NudgeMemory()
    return [
        asyncio.create_task(every_minute(lambda: birthdays_once(bot, api, chat_id, sent, app_url), name="birthdays"), name="birthdays"),
        asyncio.create_task(every_minute(lambda: nudge_once(bot, api, chat_id, memory, app_url), name="people-nudge"), name="people-nudge"),
    ]


# --- /people ------------------------------------------------------------------------------


def _summary_line(n: int, person: dict[str, Any]) -> str:
    row = f"<b>{n}.</b> {esc(truncate(str(person['name']), NAME_CHARS))}"
    if person.get("meta"):
        row += f" · <i>{esc(truncate(str(person['meta']), 50))}</i>"
    return row


def person_text(person: dict[str, Any]) -> str:
    """👤 <b>Anna Nováková</b> · family, friends, then the birthday, the last talk, contacts, gifts, notes."""
    head = f"👤 <b>{esc(truncate(str(person['name']), 60))}</b>"
    if person.get("tags"):
        head += f" · <i>{esc(', '.join(person['tags']))}</i>"
    lines = [head]
    birthday = person.get("birthday")
    if birthday:
        days = int(birthday.get("daysLeft") or 0)
        when = "🎉 today" if days == 0 else birthday_when(days)
        extra = f" · turns {int(birthday['age'])}" if birthday.get("age") is not None else ""
        lines.append(f"🎂 {esc(birthday['label'])} · {when}{extra}")
    last = esc(person.get("last") or "")
    if person.get("cadence"):
        last += f" · {esc(person['cadence'])}"
    if person.get("overdueDays") is not None:
        overdue = int(person["overdueDays"])
        last += " · <b>due today</b>" if overdue == 0 else f" · <b>{plural(overdue, 'day')} overdue</b>"
    lines.append(f"💬 {last}")
    contacts = person.get("contacts") or []
    if contacts:
        lines.append("")
        for c in contacts:
            value = esc(truncate(str(c.get("value") or ""), 60))
            href = c.get("href")
            if href and str(href).startswith("https://"):
                value = link(str(href), value)
            elif c.get("kind") in ("phone", "whatsapp", "email"):
                value = f"<code>{value}</code>"
            lines.append(f"{c.get('emoji') or '•'} {value} · <i>{esc(c.get('label') or '')}</i>")
    gifts = person.get("gifts") or []
    if gifts:
        lines += ["", "🎁 <b>Gift ideas</b>", *gift_lines(gifts, int(person.get("giftsMore") or 0))]
    recent = person.get("recent") or []
    if recent:
        lines += ["", "🗒 <b>Lately</b>"]
        lines += [f"{esc(r.get('dayLabel') or '')} · {esc(truncate(str(r.get('note') or ''), 80))}" for r in recent]
    notes = str(person.get("notes") or "").strip()
    if notes:
        cut = notes if len(notes) <= NOTES_CHARS else notes[: NOTES_CHARS - 1].rstrip() + "…"
        lines += ["", f"<i>{esc(cut)}</i>"]
    return "\n".join(lines)


def person_keyboard(person: dict[str, Any]) -> InlineKeyboardMarkup:
    row = [_talked_button(person["id"])]
    open_button = url_button("↗ Open", person.get("url"))
    if open_button:
        row.append(open_button)
    return InlineKeyboardMarkup(inline_keyboard=[row])


def lookup_text(data: dict[str, Any]) -> str:
    kind = data.get("kind")
    if kind == "person":
        return person_text(data["person"])
    if kind == "matches":
        query = esc(truncate(str(data.get("query") or ""), 40))
        people = data.get("people") or []
        if not people:
            return f"👤 <b>Nobody called “{query}”</b>\n<i>Try part of the name, a tag or a phone number.</i>"
        lines = [f"👤 <b>{query}</b> · {plural(len(people), 'match', 'matches')}", ""]
        lines += [_summary_line(n, p) for n, p in enumerate(people, start=1)]
        if data.get("more"):
            lines += ["", "<i>More in the app: try a longer name.</i>"]
        return "\n".join(lines)
    # The overview: /people alone.
    birthdays = data.get("birthdays") or []
    overdue = data.get("overdue") or []
    if not int(data.get("total") or 0):
        return "👤 <b>People</b>\nNobody here yet. Add someone in the app to get birthday reminders."
    lines = ["👤 <b>People</b>"]
    if birthdays:
        lines += ["", "🎂 <b>Birthdays</b> · next 30 days", *(_summary_line(n, p) for n, p in enumerate(birthdays, start=1))]
    if overdue:
        start = len(birthdays) + 1
        lines += ["", "👋 <b>Time to catch up</b>", *(_summary_line(n, p) for n, p in enumerate(overdue, start=start))]
    if not birthdays and not overdue:
        lines += ["", "No birthdays in the next 30 days, and nobody is overdue. 🌤"]
    lines += ["", "<i>/people name shows one person.</i>"]
    return "\n".join(lines)


def lookup_keyboard(data: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup | None:
    """One person: 💬 Talked today and ↗ Open. The overview and matches: a number per person,
    then ↗ People and 📱 Open People."""
    kind = data.get("kind")
    if kind == "person":
        return person_keyboard(data["person"])
    listed = (data.get("people") or []) if kind == "matches" else [*(data.get("birthdays") or []), *(data.get("overdue") or [])]
    numbers = [
        InlineKeyboardButton(text=str(n), callback_data=PeopleCb(action="op", id=p["id"]).pack())
        for n, p in enumerate(listed, start=1)
        if p.get("id")
    ]
    rows = [numbers[i : i + 5] for i in range(0, len(numbers), 5)]
    links = _people_links(data.get("url"), app_url)
    if links:
        rows.append(links)
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


def talked_note(data: dict[str, Any]) -> str:
    """The line added to a card after 💬: "✓ Talked with Anna today"."""
    name = esc(truncate(first_name(str(data.get("name") or "")), NAME_CHARS))
    return f"<i>✓ Talked with {name} today</i>" if data.get("added", True) else f"<i>✓ Already logged today with {name}</i>"


_TALKED_NOTE = re.compile(r"\n\n<i>✓ (?:Talked with .* today|Already logged today with .*)</i>$")


def with_talked_note(card: str, data: dict[str, Any]) -> str:
    """The card with the 💬 note at its end, in place of the one an earlier tap left there."""
    return f"{_TALKED_NOTE.sub('', card)}\n\n{talked_note(data)}"


def without_talked(markup: InlineKeyboardMarkup | None, person_id: str) -> InlineKeyboardMarkup | None:
    """The same keyboard without the 💬 button for `person_id` (the others stay)."""
    if markup is None:
        return None
    packed = PeopleCb(action="tk", id=person_id).pack()
    rows = [[b for b in row if b.callback_data != packed] for row in markup.inline_keyboard]
    rows = [row for row in rows if row]
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None
