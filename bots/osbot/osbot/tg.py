"""Small Telegram helpers shared by handlers and loops."""

from __future__ import annotations

import asyncio
import contextlib
import html as html_module
import logging
import re
from collections.abc import AsyncIterator
from typing import Any

from aiogram.client.default import Default
from aiogram.client.session.middlewares.base import BaseRequestMiddleware, NextRequestMiddlewareType
from aiogram.enums import ChatAction
from aiogram.exceptions import TelegramBadRequest
from aiogram.methods import AnswerCallbackQuery, EditMessageText, SendMessage, TelegramMethod
from aiogram.methods.base import Response, TelegramType
from aiogram.types import CallbackQuery, InaccessibleMessage, InlineKeyboardMarkup, Message

log = logging.getLogger(__name__)

# Telegram's limit for one message: 4096 characters of the text it shows (after
# the HTML is parsed), counted in UTF-16 code units.
TELEGRAM_LIMIT = 4096
# A photo's (or any media's) caption: 1024, counted the same way.
CAPTION_LIMIT = 1024
# The toast or alert answering a button tap: 200, always plain text.
TOAST_LIMIT = 200

# A tag, an entity (&amp; &#128512; &#x1F600;) or one character.
_TOKEN = re.compile(r"<[^>]*>|&(?:#\d+|#x[0-9a-fA-F]+|[A-Za-z]+);|.", re.DOTALL)
_TAG_NAME = re.compile(r"<\s*(/?)\s*([A-Za-z][\w-]*)")


def _units(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def shown_length(text: str, *, html: bool = True) -> int:
    """What Telegram counts against its limit: the text it shows, in UTF-16 units."""
    return _units(plain(text) if html else text)


def fit(text: str, limit: int = TELEGRAM_LIMIT, *, tail: str = "", html: bool = True) -> str:
    """`text` + `tail`, with `text` cut short ("…") so the whole fits `limit`.

    The cut falls between lines when one is near, never inside a tag or an
    entity, and the tags left open are closed. `tail` (a status line) is kept
    whole. `html=False` for a message sent as plain text.
    """
    if shown_length(text + tail, html=html) <= limit:
        return text + tail
    # Room for "…"; a cut at a line break drops the "\n" it ends on and adds "\n…".
    budget = limit - shown_length(tail, html=html) - 1
    if budget <= 0:
        return fit(tail, limit, html=html) if tail else ""
    tokens = _TOKEN.findall(text) if html else list(text)
    used = 0
    end = 0  # characters of `text` kept
    stack: list[tuple[str, int, int]] = []  # open tags: (name, where the tag starts, where it ends)
    line: tuple[int, list[tuple[str, int, int]]] | None = None  # the last line break: (where, open tags)
    for token in tokens:
        tag = _TAG_NAME.match(token) if html and token.startswith("<") else None
        if tag:
            closing, name = tag.group(1), tag.group(2).lower()
            if not closing:
                stack.append((name, end, end + len(token)))
            elif stack and stack[-1][0] == name:
                stack.pop()
            end += len(token)
            continue
        width = _units(html_module.unescape(token) if html and token.startswith("&") else token)
        if used + width > budget:
            break
        if token == "\n" and used >= budget // 2:  # a line break past halfway: a clean place to cut
            line = (end, list(stack))
        used += width
        end += len(token)
    marker = "…"
    if line is not None:
        end, stack = line
        marker = "\n…"
    # Drop whitespace and tags opened right at the cut (nothing of theirs is shown).
    while True:
        kept = text[:end].rstrip()
        if stack and stack[-1][2] >= len(kept):
            end = stack.pop()[1]
            continue
        end = len(kept)
        break
    closing = "".join(f"</{name}>" for name, _, _ in reversed(stack))
    return text[:end] + closing + marker + tail


def _is_html(bot: Any, mode: Any) -> bool:
    if isinstance(mode, Default):
        mode = bot.default[mode.name] if bot.default else None
    return str(mode).lower() == "html"


def _fit_caption(bot: Any, holder: Any) -> Any:
    """A method or an album item with its caption cut to CAPTION_LIMIT (unless it brings
    its own entities). Album items are frozen: a cut one comes back as a copy."""
    caption = getattr(holder, "caption", None)
    if not isinstance(caption, str) or not caption or getattr(holder, "caption_entities", None):
        return holder
    cut = fit(caption, CAPTION_LIMIT, html=_is_html(bot, getattr(holder, "parse_mode", None)))
    if cut == caption:
        return holder
    if holder.model_config.get("frozen"):
        return holder.model_copy(update={"caption": cut})
    holder.caption = cut
    return holder


class FitToTelegram(BaseRequestMiddleware):
    """Cuts every text the bot sends to Telegram's limit for it (`fit`): a message
    (sent or edited) to 4096 characters, a media caption to 1024, the toast or
    alert answering a tap to 200.

    The last guard: a text over the limit is refused outright, and a loop
    would retry it every minute. Cards that know better (the assistant's
    confirm card, the morning brief) shorten themselves first.
    """

    async def __call__(self, make_request: NextRequestMiddlewareType[TelegramType], bot: Any, method: TelegramMethod[TelegramType]) -> Response[TelegramType]:
        if isinstance(method, SendMessage | EditMessageText):
            if method.text and not method.entities:
                method.text = fit(method.text, html=_is_html(bot, method.parse_mode))
        elif isinstance(method, AnswerCallbackQuery):
            if method.text:
                method.text = fit(method.text, TOAST_LIMIT, html=False)
        else:
            _fit_caption(bot, method)  # SendPhoto, SendDocument, EditMessageCaption, CopyMessage…
            media = getattr(method, "media", None)  # SendMediaGroup's album, EditMessageMedia's item
            if isinstance(media, list):
                method.media = [_fit_caption(bot, item) for item in media]
            elif media is not None and not isinstance(media, str):
                method.media = _fit_caption(bot, media)
        return await make_request(bot, method)


async def send_card(bot: Any, chat_id: int, text: str, markup: InlineKeyboardMarkup | None = None) -> Any:
    """Sends a message; if Telegram refuses its keyboard (a bad URL), sends it without one.

    Used by the loops, where a refused message would otherwise be retried (and
    refused) every minute.
    """
    try:
        return await bot.send_message(chat_id, text, reply_markup=markup)
    except TelegramBadRequest:
        if markup is None:
            raise
        log.warning("message refused with its keyboard; sending it without", exc_info=True)
        return await bot.send_message(chat_id, text)


async def edit(message: Any, text: str, markup: Any = None) -> None:
    """Edits a message in place. Same content = no-op; uneditable = a new message instead."""
    try:
        await message.edit_text(text, reply_markup=markup)
    except TelegramBadRequest as error:
        if "not modified" in str(error):
            return
        if "can't be edited" in str(error) or "not found" in str(error):
            await message.answer(text, reply_markup=markup)
            return
        raise


async def edit_markup(message: Any, markup: Any = None) -> None:
    try:
        await message.edit_reply_markup(reply_markup=markup)
    except TelegramBadRequest as error:
        if "not modified" not in str(error):
            raise


async def typing(message: Any) -> None:
    """Shows "typing…" while a slow call runs (cleared by the next message). Never fails."""
    bot = getattr(message, "bot", None)
    chat = getattr(message, "chat", None)
    if bot is None or chat is None:
        return
    try:
        await bot.send_chat_action(chat_id=chat.id, action=ChatAction.TYPING)
    except Exception:
        log.debug("could not send the typing action", exc_info=True)


def accessible(callback: CallbackQuery) -> Message | None:
    """The message a button belongs to, or None when Telegram no longer gives it to us."""
    message = callback.message
    if message is None or isinstance(message, InaccessibleMessage):
        return None  # deleted or too old
    return message


@contextlib.asynccontextmanager
async def keep_typing(message: Any, every: float = 4.0) -> AsyncIterator[None]:
    """Keeps "typing…" up while a long call runs (Telegram clears it after about 5 s)."""

    async def loop() -> None:
        while True:
            await asyncio.sleep(every)
            await typing(message)

    await typing(message)
    task = asyncio.create_task(loop())
    try:
        yield
    finally:
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await task


_TAGS = re.compile(r"<[^>]+>")


def plain(html_text: str) -> str:
    """HTML as the text Telegram would show, for when it refuses the markup."""
    return html_module.unescape(_TAGS.sub("", html_text))


async def answer_html(message: Any, text: str, markup: Any = None) -> Any:
    """Sends HTML into the message's chat; if Telegram can't parse it, the same words as plain text."""
    try:
        return await message.answer(text, reply_markup=markup)
    except TelegramBadRequest as error:
        if "parse" not in str(error) and "entit" not in str(error):
            raise
        log.warning("message refused as HTML; sending it as plain text", exc_info=True)
        return await message.answer(plain(text), reply_markup=markup, parse_mode=None)
