"""Trips: the "you leave tomorrow" card and the trip line of the morning brief.

Once a minute the bot asks the web app which departure cards are due. The web
app owns the schedule (src/modules/trips/lib/reminders.ts): at 18:00 in the
owner's time zone on the evening before a trip's first day; a card the bot
missed while it was down still goes out until noon on the day. Each card is
sent, then acknowledged, so it goes out once also across restarts
(osbot_deliveries, kind "trip"; the key is the trip and its first day, so a
trip moved to other dates gets a new card).

A card: "🧳 Lisbon tomorrow · 1–8 May 2027", the packing progress, the first
thing on the plan, and any document warning (names and dates only), with
↗ Open and 📱 Open Trip (the Trip Mini App, https only). Trips are private:
no inline mode, no public links.

During a trip the morning brief adds "🧳 Lisbon · Day 3 of 8" and today's plan
(and its keyboard 📱 Open Trip, brief.py).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram.types import InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import trip_app_button, url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

BRIEF_ITEMS = 5
KIND_EMOJI = {"transport": "🚆", "stay": "🏨", "activity": "📍", "other": "📝"}


def packing_line(packing: dict[str, Any] | None) -> str:
    """🎒 Packed 12 of 20 / 🎒 All packed / 🎒 No packing list yet."""
    packed, total = int((packing or {}).get("packed") or 0), int((packing or {}).get("total") or 0)
    if not total:
        return "🎒 No packing list yet"
    if packed >= total:
        return f"🎒 All packed ({total})"
    return f"🎒 Packed {packed} of {total}"


def first_line(first: dict[str, Any] | None) -> str | None:
    """🚆 Sat 1 May · 07:15 · Flight PRG → LIS · ref X7K2PQ."""
    if not first:
        return None
    parts = [esc(first.get("dayLabel") or first.get("day") or "")]
    if first.get("time"):
        parts.append(esc(first["time"]))
    parts.append(f"<b>{esc(truncate(first['title'], 80))}</b>")
    if first.get("bookingRef"):
        parts.append(f"ref <code>{esc(truncate(first['bookingRef'], 40))}</code>")
    line = f"{first.get('emoji') or '📍'} " + " · ".join(p for p in parts if p)
    if first.get("address"):
        line += f"\n    {esc(truncate(first['address'], 100))}"
    return line


def trip_text(item: dict[str, Any]) -> str:
    """🧳 <b>Lisbon tomorrow</b> · 1–8 May 2027, then packing, the first item and document warnings."""
    when = "today" if item.get("late") else "tomorrow"
    head = f"🧳 <b>{esc(truncate(item['name'], 60))} {when}</b> · {esc(item.get('dateLabel') or '')}"
    lines = [head]
    if item.get("destinations"):
        lines.append(f"<i>{esc(truncate(item['destinations'], 120))}</i>")
    lines += ["", packing_line(item.get("packing"))]
    first = first_line(item.get("first"))
    lines.append(first if first else "🗺 Nothing on the plan yet")
    for doc in (item.get("documents") or [])[:4]:
        icon = "⛔" if doc.get("tone") == "bad" else "⚠️"
        lines.append(f"{icon} {esc(truncate(doc['name'], 40))}: {esc(truncate(doc.get('message') or '', 140))}")
    if item.get("late"):
        lines += ["", "<i>Due last evening; I was offline then.</i>"]
    return "\n".join(lines)


def trip_keyboard(item: dict[str, Any], app_url: str | None = None) -> InlineKeyboardMarkup | None:
    """↗ Open (the trip in anwar.os) and 📱 Open Trip (the Mini App, https only)."""
    row = [b for b in (url_button("↗ Open", item.get("url")), trip_app_button(app_url)) if b]
    return InlineKeyboardMarkup(inline_keyboard=[row]) if row else None


def trip_brief_lines(trip: dict[str, Any] | None) -> list[str]:
    """The brief's trip part: 🧳 <b>Lisbon</b> · Day 3 of 8, then today's plan (up to 5 lines)."""
    if not trip:
        return []
    lines = ["", f"🧳 <b>{esc(truncate(trip['name'], 60))}</b> · {esc(trip.get('dayLabel') or '')}"]
    items = trip.get("items") or []
    for i in items[:BRIEF_ITEMS]:
        emoji = KIND_EMOJI.get(i.get("kind") or "", "📍")
        title = esc(truncate(i["title"], 70))
        if i.get("ending"):
            title = f"Check-out: {title}" if i.get("kind") == "stay" else f"Ends: {title}"
        time = f"{esc(i['time'])} " if i.get("time") else ""
        lines.append(f"{emoji} {time}{title}")
    if len(items) > BRIEF_ITEMS:
        lines.append(f"+{len(items) - BRIEF_ITEMS} more")
    if not items:
        lines.append("Nothing on the plan today.")
    return lines


async def trips_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None, app_url: str | None = None) -> int:
    """Sends the due departure cards, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.trips_due()
    except Exception:
        log.warning("could not fetch due trip reminders", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, trip_text(item), trip_keyboard(item, app_url))
        except Exception:
            log.warning("could not send a trip reminder", exc_info=True, extra={"trip_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_trips([key])
        except Exception:
            log.warning("could not ack a trip reminder", exc_info=True, extra={"trip_id": item.get("id")})
    return count


def trips_task(bot: Any, api: Any, chat_id: int, app_url: str | None = None) -> asyncio.Task:
    sent: set[str] = set()
    return asyncio.create_task(every_minute(lambda: trips_once(bot, api, chat_id, sent, app_url), name="trips"), name="trips")
