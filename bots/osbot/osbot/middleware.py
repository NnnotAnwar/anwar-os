"""Outer update middleware: only the owner's chat is ever served."""

from __future__ import annotations

import logging
from collections.abc import Awaitable, Callable
from typing import Any

from aiogram import BaseMiddleware
from aiogram.types import Chat, TelegramObject, Update

from .texts import NOT_OWNER

log = logging.getLogger(__name__)


class OwnerOnlyMiddleware(BaseMiddleware):
    def __init__(self, owner_chat_id: int):
        self.owner_chat_id = owner_chat_id
        # Inline queries refused since start (logged as a count, never their text).
        self.refused_inline = 0

    async def __call__(
        self,
        handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
        event: TelegramObject,
        data: dict[str, Any],
    ) -> Any:
        if isinstance(event, Update) and (event.inline_query is not None or event.chosen_inline_result is not None):
            return await self._inline(handler, event, data)

        chat: Chat | None = data.get("event_chat")
        if chat is not None and chat.id == self.owner_chat_id:
            return await handler(event, data)

        user = data.get("event_from_user")
        log.info(
            "refused update from someone else",
            extra={"chat_id": getattr(chat, "id", None), "user_id": getattr(user, "id", None)},
        )
        if isinstance(event, Update):
            try:
                # Refuse only in private chats: in a group someone added the bot
                # to, every message would get a reply (noise, and it shows the
                # bot is alive).
                if event.message is not None and event.message.chat.type == "private":
                    await event.message.answer(NOT_OWNER)
                elif event.callback_query is not None and getattr(chat, "type", None) == "private":
                    await event.callback_query.answer(NOT_OWNER, show_alert=True)
            except Exception:
                log.warning("could not send the refusal", exc_info=True)
        return None

    async def _inline(
        self,
        handler: Callable[[TelegramObject, dict[str, Any]], Awaitable[Any]],
        event: Update,
        data: dict[str, Any],
    ) -> Any:
        """Inline queries come from a user, not a chat: the owner is the user whose
        private chat is the owner's chat (the same id). Anyone else gets an empty,
        personal, uncached answer, so nothing hints that the bot has data."""
        user = data.get("event_from_user")
        if user is not None and user.id == self.owner_chat_id:
            return await handler(event, data)
        self.refused_inline += 1
        log.info("refused an inline query from someone else", extra={"refused_inline": self.refused_inline})
        if event.inline_query is not None:
            try:
                await event.inline_query.answer([], cache_time=0, is_personal=True)
            except Exception:
                log.warning("could not answer the refused inline query", exc_info=True)
        return None
