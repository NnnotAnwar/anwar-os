"""Warranties: "warranty ends soon" reminders and /warranty <name>.

Once a minute the bot asks the web app which reminder cards are due. The web
app owns the schedule (src/modules/warranties/lib/reminders.ts): at 10:00 in
the owner's time zone 30 days and 7 days before a purchase's warranty ends.
A card the bot missed while it was down comes late, once (within a week); a
30-day card never sent is dropped once the 7-day one is due. A claimed
purchase (a claim open, or replaced / refunded) gets none. Each card is sent,
then acknowledged, so it goes out once also across restarts (osbot_deliveries,
kind "warranty").

A card: "🛡 Warranty on Dyson V12 ends in 30 days · 14 Jan 2027", the shop and
the purchase, with 🧾 Receipt (when one is linked) and ↗ Open.

/warranty <name> finds a purchase and shows its dates with the same buttons;
several matches come as a numbered list, /warranty alone lists what's under
warranty, ending soonest first. Warranties are private: no inline mode, no
public links (the receipt opens in the app, behind the owner's sign-in).
"""

from __future__ import annotations

import asyncio
import logging
from typing import Any

from aiogram.filters.callback_data import CallbackData
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup

from .fmt import esc, plural, truncate
from .keyboards import url_button
from .loops import every_minute
from .tg import send_card

log = logging.getLogger(__name__)

NAME_CHARS = 60


class WarrantyCb(CallbackData, prefix="wy"):
    """op = show purchase `id`'s card (from the matches list)."""

    action: str
    id: str


def ends_in(days: int) -> str:
    """"ends in 30 days" / "ends tomorrow" / "ends today" / "has ended"."""
    if days > 1:
        return f"ends in {days} days"
    if days == 1:
        return "ends tomorrow"
    if days == 0:
        return "ends today"
    return "has ended"


def reminder_text(item: dict[str, Any]) -> str:
    """🛡 <b>Warranty on Dyson V12 ends in 30 days</b> · 14 Jan 2027, then the shop and the purchase."""
    name = esc(truncate(str(item.get("name") or ""), NAME_CHARS))
    head = f"🛡 <b>Warranty on {name} {ends_in(int(item.get('daysLeft') or 0))}</b> · {esc(item.get('dateLabel') or '')}"
    parts = [esc(truncate(str(item.get("shop") or ""), 40)), esc(item.get("purchaseLabel") or "")]
    lines = [head]
    context = " · ".join(p for p in parts if p)
    if context:
        lines.append(f"<i>{context}</i>")
    if item.get("late"):
        lines.append(f"<i>Meant for {esc(item.get('sendLabel') or '')}; I was offline then.</i>")
    if not item.get("receiptUrl"):
        lines.append("No receipt linked yet: add a photo of it in the app.")
    return "\n".join(lines)


def card_keyboard(item: dict[str, Any]) -> InlineKeyboardMarkup | None:
    """🧾 Receipt (when linked) · ↗ Open."""
    row = [b for b in (url_button("🧾 Receipt", item.get("receiptUrl")), url_button("↗ Open", item.get("url"))) if b]
    return InlineKeyboardMarkup(inline_keyboard=[row]) if row else None


# --- /warranty ------------------------------------------------------------------------


def item_text(item: dict[str, Any]) -> str:
    """One purchase: name, status, when it's covered until, bought where and when, serial number."""
    name = esc(truncate(str(item.get("name") or ""), NAME_CHARS))
    lines = [f"🛡 <b>{name}</b> · {esc(item.get('statusLabel') or '')}"]
    detail = item.get("statusDetail")
    if detail:
        lines.append(esc(detail))
    bought = " · ".join(p for p in (esc(truncate(str(item.get("shop") or ""), 40)), esc(item.get("purchaseLabel") or "")) if p)
    if bought:
        lines.append(bought)
    lines.append(f"Covered until <b>{esc(item.get('endsLabel') or '')}</b> ({esc(item.get('periodLabel') or '')})")
    if item.get("serialNumber"):
        lines.append(f"Serial <code>{esc(truncate(str(item['serialNumber']), 60))}</code>")
    if not item.get("receiptUrl"):
        lines.append("<i>No receipt linked yet.</i>")
    others = int(item.get("otherFiles") or 0)
    if others:
        lines.append(f"<i>+{plural(others, 'more file')} in the app</i>")
    return "\n".join(lines)


def _summary_line(n: int, item: dict[str, Any]) -> str:
    meta = f" · <i>{esc(item['meta'])}</i>" if item.get("meta") else ""
    return f"<b>{n}.</b> {esc(truncate(str(item.get('name') or ''), 50))}{meta}"


def lookup_text(data: dict[str, Any]) -> str:
    kind = data.get("kind")
    if kind == "item":
        return item_text(data["item"])
    query = esc(truncate(str(data.get("query") or ""), 40))
    if kind == "none":
        return f"🛡 <b>No purchase matches “{query}”</b>\n<i>Try the shop, a word from the name or part of the serial number.</i>"
    items = data.get("items") or []
    if kind == "matches":
        lines = [f"🛡 <b>{query}</b> · {plural(len(items) + int(data.get('more') or 0), 'match', 'matches')}", ""]
        lines += [_summary_line(n, i) for n, i in enumerate(items, start=1)]
        if data.get("more"):
            lines += ["", "<i>More in the app: try a longer name.</i>"]
        lines += ["", "<i>Tap a number for its dates and receipt.</i>"]
        return "\n".join(lines)
    # The overview: /warranty alone.
    active = int(data.get("active") or 0)
    if not active:
        return "🛡 <b>Warranties</b>\nNothing under warranty yet. Add a purchase in the app, or tap 🛡 Add warranty after a receipt in the expense bot."
    ending = int(data.get("ending") or 0)
    head = f"🛡 <b>Warranties</b> · {active} under warranty" + (f" · {ending} ending soon" if ending else "")
    lines = [head, ""]
    lines += [_summary_line(n, i) for n, i in enumerate(items, start=1)]
    if active > len(items):
        lines += ["", f"<i>+{active - len(items)} more in the app</i>"]
    lines += ["", "<i>/warranty name finds one and its receipt.</i>"]
    return "\n".join(lines)


def lookup_keyboard(data: dict[str, Any]) -> InlineKeyboardMarkup | None:
    kind = data.get("kind")
    if kind == "item":
        return card_keyboard(data["item"])
    listed = data.get("items") or []
    numbers = [
        InlineKeyboardButton(text=str(n), callback_data=WarrantyCb(action="op", id=i["id"]).pack())
        for n, i in enumerate(listed, start=1)
        if i.get("id")
    ]
    rows = [numbers[i : i + 5] for i in range(0, len(numbers), 5)]
    link = url_button("↗ Warranties", data.get("url"))
    if link:
        rows.append([link])
    return InlineKeyboardMarkup(inline_keyboard=rows) if rows else None


# --- the reminder loop ------------------------------------------------------------------


async def warranties_once(bot: Any, api: Any, chat_id: int, sent: set[str] | None = None) -> int:
    """Sends the due reminder cards, one per purchase, each acked after it's sent. Returns how many.

    `sent` remembers the keys sent by this process, so a failing ack doesn't repeat a card every
    minute until the bot restarts.
    """
    sent = sent if sent is not None else set()
    try:
        data = await api.warranties_due()
    except Exception:
        log.warning("could not fetch due warranty reminders", exc_info=True)
        return 0
    count = 0
    for item in data.get("items") or []:
        key = item.get("key")
        if not key or key in sent:
            continue
        try:
            await send_card(bot, chat_id, reminder_text(item), card_keyboard(item))
        except Exception:
            log.warning("could not send a warranty reminder", exc_info=True, extra={"item_id": item.get("id")})
            continue  # not acked: retried next minute
        sent.add(key)
        count += 1
        try:
            await api.ack_warranties([key])
        except Exception:
            log.warning("could not ack a warranty reminder", exc_info=True, extra={"item_id": item.get("id")})
    return count


def warranties_task(bot: Any, api: Any, chat_id: int) -> asyncio.Task:
    sent: set[str] = set()
    return asyncio.create_task(every_minute(lambda: warranties_once(bot, api, chat_id, sent), name="warranties"), name="warranties")
