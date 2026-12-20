"""Inline queries ("@osbot coffee" in any chat): the owner's items as ready messages.

Strangers never get here: the owner-only middleware answers them with nothing.
The query text is never logged.
"""

from __future__ import annotations

import logging

from aiogram import Router, types

from .. import inline
from ..api import OsbotApi

log = logging.getLogger(__name__)


async def on_inline_query(query: types.InlineQuery, api: OsbotApi) -> None:
    text = (query.query or "").strip()[: inline.MAX_QUERY]
    try:
        data = await api.inline(text)
    except Exception as error:
        log.warning("inline query failed", extra={"error": type(error).__name__})
        await query.answer([], cache_time=inline.CACHE_TIME, is_personal=True, button=inline.button(inline.UNAVAILABLE))
        return
    results = inline.results(data)
    hint = inline.button(inline.TYPE_HINT) if not results and not text else None
    await query.answer(results, cache_time=inline.CACHE_TIME, is_personal=True, button=hint)


def make_router() -> Router:
    router = Router(name="inline")
    router.inline_query.register(on_inline_query)
    return router
