"""/find <text>: the app's global search; without text, a ForceReply prompt whose answer is searched."""

from __future__ import annotations

from aiogram import Router, types
from aiogram.filters import Command, CommandObject

from ..api import OsbotApi
from ..errors import describe
from ..find import PROMPT, find_keyboard, find_text, is_prompt, prompt_reply
from ..tg import typing

MAX_QUERY = 100  # SEARCH_MAX_QUERY in src/core/search-rank.ts
TOO_LONG = f"✋ <b>That's too long to search for</b>\nUp to {MAX_QUERY} characters."


async def search(message: types.Message, query: str, api: OsbotApi) -> None:
    if len(query) > MAX_QUERY:
        await message.reply(TOO_LONG)
        return
    await typing(message)
    try:
        data = await api.find(query)
    except Exception as error:
        await message.reply(describe(error, action="find").html())
        return
    await message.reply(find_text(data, query), reply_markup=find_keyboard(data))


async def cmd_find(message: types.Message, command: CommandObject, api: OsbotApi) -> None:
    query = (command.args or "").strip()
    if not query:
        await message.answer(PROMPT, reply_markup=prompt_reply())
        return
    await search(message, query, api)


def find_prompt_answer(message: types.Message) -> bool:
    """Filter: a reply to our "Find" prompt."""
    original = message.reply_to_message
    sender = getattr(original, "from_user", None)
    return original is not None and sender is not None and sender.is_bot and is_prompt(original.text)


async def answer_find_prompt(message: types.Message, api: OsbotApi) -> None:
    query = (message.text or message.caption or "").strip()
    if not query:
        await message.answer(PROMPT, reply_markup=prompt_reply())
        return
    await search(message, query, api)


def make_router() -> Router:
    router = Router(name="find")
    router.message.register(cmd_find, Command("find"))
    router.message.register(answer_find_prompt, find_prompt_answer)
    return router
