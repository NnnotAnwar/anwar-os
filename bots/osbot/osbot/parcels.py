"""Parcels: the background tracking check, status-change cards and /parcels.

Once a minute the bot asks the web app to check the parcels whose next check
has come (POST parcels/refresh). The web app owns the schedule
(src/modules/parcels/lib/status.ts nextCheck): every 30 min while a parcel is
moving, less often as it goes quiet, never after it's delivered or 30 days
old, and only for carriers with an API it may use. Then the bot asks which
status changes it hasn't announced (GET parcels/updates/due) and sends one
card per parcel and status, acked after it's sent, so it goes out once also
across restarts (osbot_deliveries, kind "parcel").

A card: "📦 <b>Headphones</b> · Ready for pickup at Z-BOX Anděl · until 28 Dec"
with ↗ Track (the carrier's page) and ✓ Picked up (done and archived).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, truncate
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

EMOJI = "📦"
LIST_SHOWN = 10


class ParcelCb(CallbackData, prefix="pc"):
    """p = ✓ Picked up parcel `id` on its card | l = the same from the /parcels list."""

    action: str
    id: str


def parcel_line(parcel: dict[str, Any]) -> str:
    """📦 <b>Headphones</b> · Ready for pickup at Z-BOX Anděl · until 28 Dec"""
    title = esc(truncate(str(parcel.get("title") or "Parcel"), 60))
    line = esc(str(parcel.get("line") or parcel.get("statusLabel") or ""))
    return f"{EMOJI} <b>{title}</b> · {line}" if line else f"{EMOJI} <b>{title}</b>"


def parcel_text(parcel: dict[str, Any]) -> str:
    """The card: the line, then the carrier's own words (when they add something) and the carrier."""
    lines = [parcel_line(parcel)]
    detail = " ".join(str(parcel.get("detail") or "").split())
    if detail:
        lines.append(f"<i>{esc(truncate(detail, 200))}</i>")
    carrier = " · ".join(str(x) for x in (parcel.get("carrierLabel"), parcel.get("numberLabel")) if x)
    if carrier:
        lines.append(esc(carrier))
    return "\n".join(lines)


def _button(text: str, data: CallbackData) -> InlineKeyboardButton:
    return InlineKeyboardButton(text=text, callback_data=data.pack())


def parcel_keyboard(parcel: dict[str, Any]) -> InlineKeyboardMarkup:
    """↗ Track (the carrier's page; the parcel in the app when the carrier has none) · ✓ Picked up."""
    row: list[InlineKeyboardButton] = []
    link = url_button("↗ Track", parcel.get("trackUrl")) or url_button("↗ Open", parcel.get("url"))
    if link:
        row.append(link)
    if parcel.get("open", True) and parcel.get("id"):
        row.append(_button("✓ Picked up", ParcelCb(action="p", id=parcel["id"])))
    return InlineKeyboardMarkup(inline_keyboard=[row] if row else [])


def picked_up_note() -> str:
    return "<i>✓ Picked up · archived</i>"


def parcels_text(data: dict[str, Any]) -> str:
    """/parcels: ready for pickup first, then on the way; or how to add one."""
    items = data.get("items") or []
    if not items:
        return (
            f"{EMOJI} <b>No parcels on the way</b>\n"
            "Send me a tracking number, or forward the shipping email or SMS, and tap 📦 Parcel. "
            "<code>/parcel Z 123 4567 890 Headphones</code> works too."
        )
    ready = sum(1 for p in items if p.get("status") == "ready_for_pickup")
    head = f"{EMOJI} <b>Parcels</b> · {len(items)} on the way" + (f" · {ready} to pick up" if ready else "")
    lines = [head, ""]
    for i, parcel in enumerate(items[:LIST_SHOWN], start=1):
        title = esc(truncate(str(parcel.get("title") or "Parcel"), 50))
        lines.append(f"{i}. <b>{title}</b> · {esc(str(parcel.get('line') or parcel.get('statusLabel') or ''))}")
    more = len(items) - LIST_SHOWN
    if more > 0:
        lines.append(f"<i>+{more} more in the app</i>")
    return "\n".join(lines)


def parcels_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup | None:
    """✓ <n> for each parcel waiting at a pickup point (Picked up), then ↗ Open Parcels."""
    items = (data.get("items") or [])[:LIST_SHOWN]
    picks = [
        _button(f"✓ {i} picked up", ParcelCb(action="l", id=p["id"]))
        for i, p in enumerate(items, start=1)
        if p.get("status") == "ready_for_pickup" and p.get("id")
    ]
    rows = [picks[i : i + 2] for i in range(0, len(picks), 2)]
    link = url_button("↗ Open Parcels", data.get("url"))
    if link:
        rows.append([link])
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


async def parcels_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None) -> int:
    """Asks the web app to check due parcels, then sends the status-change cards, each acked after it's sent.
    Returns how many were sent. `sent` remembers the keys sent by this process, so a failing ack
    doesn't repeat a card every minute until the bot restarts."""
    sent = sent if sent is not None else set()
    try:
        await api.parcels_refresh()
    except Exception:
        # The cards for changes already found can still go out.
        log.warning("could not run the parcel check", exc_info=True)
    try:
        data = await api.parcels_due()
    except Exception:
        log.warning("could not fetch parcel updates", exc_info=True)
        return 0
    count = 0
    for parcel in data.get("items") or []:
        key = parcel.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, parcel_text(parcel), parcel_keyboard(parcel))
        except Exception:
            log.warning("could not send a parcel update", exc_info=True, extra={"parcel_id": parcel.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_parcels([key])
        except Exception:
            log.warning("could not ack a parcel update", exc_info=True, extra={"parcel_id": parcel.get("id")})
    return count


def parcels_task(bot: Any, api: Any, chat_id: int) -> asyncio.Task:
    sent: set[str] = set()
    return asyncio.create_task(every_minute(lambda: parcels_once(bot, api, chat_id, sent), name="parcels"), name="parcels")
