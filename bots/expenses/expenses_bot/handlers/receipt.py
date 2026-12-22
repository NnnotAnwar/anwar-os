"""A photo of a receipt -> the usual category picker, as if the total had been typed.

    📷 photo ─▶ typing… ─▶ anwar.os asks Claude (the bot holds no key)
                           │
    🧾 Read from the receipt
    💸 312.50 CZK · Albert · Yesterday
    Looks like 🍔 Food: tap ✓ to save, or pick another:   [✓ 🍔 Food] [🛒 …] [🎉 …] … [✖ Cancel]
                           │
    tap ─▶ POST expenses (like "312.50 Albert" typed and picked) ─▶ the usual saved card

The picker is expense.show_picker, the one a typed "250 coffee" gets: the same draft
in memory, the same buttons, the same save. So a receipt in another currency behaves
like "12 eur lunch" (an account in that currency, or the default one at the ČNB rate
with "· 12.00 EUR" kept in the note), and the receipt's date is the expense's date.

A caption wins: "250 food" is used as typed (no AI call); a caption that isn't an
entry names the category when it is one ("food"), else it becomes the note.

The photo is downloaded into memory, sent once and dropped: never written to disk,
never logged, never stored by the web app either.

    ✅ Saved … [↩️ Undo] [✏️ Amount] [🏷 Category] [📝 Note]
               [🛡 Add warranty] ─▶ POST warranty ─▶ [🛡 Warranty ↗]

After a receipt is saved, its card offers 🛡 Add warranty: one tap adds the purchase
to Warranties in anwar.os (name, shop, day and price from the receipt, linked to the
expense, 24 months) with the photo kept in Files as its receipt. Only that tap keeps
the photo: the bot remembers the photo's Telegram file id (in memory, like the drafts)
and downloads it again then. After a restart it's added without the photo.
"""

from __future__ import annotations

import io
import logging
from html import escape as _escape

from aiogram import Bot, F, Router, types
from aiogram.fsm.context import FSMContext

from ..api import ApiError, BudgetApi, Category
from ..errors import describe
from ..keyboards import WarrantyCb, expense_actions, full_id
from ..money import NOTE_MAX_LENGTH, parse_entry
from ..receipt_api import NotRead, ReceiptDraft, add_warranty, read_receipt
from ..ui import keep_typing
from .common import end_flow, put_receipt, warranty_offer
from .expense import handle_entry, show_picker

log = logging.getLogger(__name__)
router = Router(name="receipt")

# Like osbot's /ask: the web app takes ≈ 4 MB of base64, so ≈ 3 MB of image.
MAX_PHOTO_BYTES = 3_000_000
# Claude scales anything larger down to about this anyway; Telegram keeps several sizes of a photo.
PHOTO_SIDE = 1600
IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}

TYPE_IT = "Type the amount instead, e.g. <code>250 food</code>."
TOO_LARGE = f"<b>✋ That image is over 3 MB</b>\nSend it as a photo (not a file), or {TYPE_IT[0].lower()}{TYPE_IT[1:]}"
WRONG_TYPE = f"<b>✋ I can read JPEG, PNG, WebP or GIF images</b>\n{TYPE_IT}"
NOT_DOWNLOADED = f"<b>⚠️ Couldn't get the photo from Telegram</b>\nSend it again, or {TYPE_IT[0].lower()}{TYPE_IT[1:]}"


def escape(text: str) -> str:
    """Telegram HTML: <, > and & only (quotes stay readable)."""
    return _escape(text, quote=False)


def picture(message: types.Message) -> str | tuple[str]:
    """(file_id,) of the picture to read, or the HTML saying why it can't go (as osbot's /ask chooses)."""
    if message.photo:
        # The largest size up to PHOTO_SIDE, else the largest small enough to send.
        light = sorted((p for p in message.photo if (p.file_size or 0) <= MAX_PHOTO_BYTES), key=lambda p: p.width * p.height)
        fitting = [p for p in light if max(p.width, p.height) <= PHOTO_SIDE]
        chosen = fitting or light
        return (chosen[-1].file_id,) if chosen else TOO_LARGE
    document = message.document
    if document is None:
        return WRONG_TYPE
    if (document.mime_type or "") not in IMAGE_TYPES:
        return WRONG_TYPE
    if (document.file_size or 0) > MAX_PHOTO_BYTES:
        return TOO_LARGE
    return (document.file_id,)


async def download(bot: Bot, file_id: str) -> bytes:
    """A picture's bytes, in memory only (a seam for the tests)."""
    buffer = io.BytesIO()
    await bot.download(file_id, destination=buffer)
    return buffer.getvalue()


def problem_text(exc: Exception) -> str:
    """Why the photo couldn't be read, and that typing the amount still works."""
    if isinstance(exc, ApiError) and exc.code == "ai_disabled":
        log.warning("read receipt: AI is off on the web app (no ANTHROPIC_API_KEY)")
        return f"<b>🔌 Receipt reading is off</b>\nANTHROPIC_API_KEY isn't set on the web app. {TYPE_IT}"
    if isinstance(exc, ApiError) and exc.code in ("unreadable", "bad_image", "rate_limited") and exc.message:
        log.info("read receipt: refused", extra={"code": exc.code, "api_message": exc.message})
        return f"<b>✋ {escape(exc.message)}</b>\n{TYPE_IT}"
    if isinstance(exc, ApiError) and exc.status == 413:
        log.info("read receipt: photo too large for the web app")
        return TOO_LARGE
    if isinstance(exc, ApiError) and exc.code == "ai_failed":
        log.warning("read receipt: Claude failed", extra={"status": exc.status, "api_message": exc.message})
        detail = escape(exc.message) if exc.message else "Claude had a problem with it."
        return f"<b>😕 Couldn't read the receipt</b>\n{detail}\n{TYPE_IT}"
    return f"{describe(exc, action='read receipt').html()}\n{TYPE_IT}"


def caption_hint(caption: str, names: list[Category]) -> tuple[Category | None, str | None]:
    """A caption that isn't an entry: (the category it names, None) or (None, the note it is)."""
    text = " ".join(caption.split())
    if not text or text.startswith("/"):
        return None, None
    wanted = text.casefold()
    category = next((c for c in names if c.name.casefold() == wanted), None)
    return (category, None) if category is not None else (None, text[:NOTE_MAX_LENGTH])


@router.message(F.photo | (F.document & F.document.mime_type.startswith("image/")))
async def on_photo(message: types.Message, state: FSMContext, api: BudgetApi) -> None:
    await end_flow(state)
    caption = (message.caption or "").strip()

    # "250 food" under the photo: exactly what typing it would do, no AI.
    entry = parse_entry(caption)
    if entry is not None:
        await handle_entry(message, state, api, entry, "income" if entry.income else "expense")
        return

    chosen = picture(message)
    if isinstance(chosen, str):
        await message.answer(chosen)
        return

    try:
        async with keep_typing(message):
            try:
                # Into memory only (never written to disk); the bytes are gone with this call.
                photo = await download(message.bot, chosen[0])
            except Exception:
                log.warning("read receipt: could not download the photo", exc_info=True)
                await message.answer(NOT_DOWNLOADED)
                return
            result = await read_receipt(api, photo)
            del photo
            names = (await api.setup()).categories_for("expense")
    except Exception as exc:
        await message.answer(problem_text(exc))
        return

    if isinstance(result, NotRead):
        log.info("read receipt: nothing to log", extra={"reason": result.reason})
        await message.answer(f"🤔 {escape(result.message)}\n{TYPE_IT}")
        return
    await show_draft(message, state, api, result, names, caption, file_id=chosen[0])


async def show_draft(
    message: types.Message,
    state: FSMContext,
    api: BudgetApi,
    draft: ReceiptDraft,
    names: list[Category],
    caption: str,
    *,
    file_id: str | None = None,
) -> None:
    suggested = next((c for c in names if c.id == draft.category_id), None)
    note: str | None = draft.note or None
    hinted, hinted_note = caption_hint(caption, names)
    if hinted is not None:
        suggested = hinted
    if hinted_note is not None:
        note = hinted_note
    source = "🧾 Read from the receipt" + (" (no date on it, so today)" if draft.date_assumed else "")
    picker = await show_picker(
        message,
        state,
        api,
        draft.amount_minor,
        note,
        draft.currency,
        draft.occurred_on,
        suggested=suggested,
        source=source,
    )
    if picker is not None:
        # For 🛡 Add warranty once it's saved: what was bought, where, the receipt's own price and the photo.
        receipt = {"f": file_id, "w": draft.summary, "s": draft.merchant, "p": [draft.amount_minor, draft.currency]}
        await put_receipt(state, picker.message_id, receipt)


# --- 🛡 Add warranty ------------------------------------------------------------------------


def warranty_toast(added: dict, offer: dict) -> tuple[str, bool]:
    """(the toast after 🛡 Add warranty, whether it needs an alert): what's covered, and what to do about the photo."""
    covered = f"Covered until {added.get('endsLabel') or ''}"
    if not added.get("created", True):
        return f"🛡 Already in Warranties · {covered}", False
    if added.get("photoSaved"):
        return f"🛡 {covered} · receipt kept in Files", False
    if added.get("photoError"):
        return f"🛡 {covered}. The photo wasn't kept: {added['photoError']} Add the receipt in the app.", True
    if offer.get("f"):
        return f"🛡 {covered}. I couldn't get the photo again: add the receipt in the app.", True
    return f"🛡 {covered}. I restarted since the photo, so add the receipt in the app.", True


@router.callback_query(WarrantyCb.filter())
async def on_add_warranty(callback: types.CallbackQuery, callback_data: WarrantyCb, state: FSMContext, api: BudgetApi) -> None:
    expense_id = full_id(callback_data.id)
    if expense_id is None:
        await callback.answer("This button is too old.", show_alert=True)
        return
    offer = await warranty_offer(state, expense_id) or {}
    photo: bytes | None = None
    if offer.get("f") and callback.bot is not None:
        try:
            # Into memory again, only for this call.
            photo = await download(callback.bot, offer["f"])
        except Exception:
            # Still worth adding: the receipt can be linked in the app.
            log.warning("add warranty: could not download the photo again", exc_info=True)
    price = offer.get("p")
    try:
        added = await add_warranty(
            api,
            expense_id,
            name=offer.get("w"),
            shop=offer.get("s"),
            price=(int(price[0]), str(price[1])) if price else None,
            photo=photo,
        )
    except Exception as exc:
        await callback.answer(describe(exc, action="add warranty").toast(), show_alert=True)
        return
    finally:
        photo = None

    edit_markup = getattr(callback.message, "edit_reply_markup", None)
    if edit_markup is not None:
        try:
            await edit_markup(reply_markup=expense_actions(expense_id, warranty_url=added.get("url")))
        except Exception:
            log.info("add warranty: could not update the card's buttons", exc_info=True)
    text, alert = warranty_toast(added, offer)
    await callback.answer(text[:200], show_alert=alert)

