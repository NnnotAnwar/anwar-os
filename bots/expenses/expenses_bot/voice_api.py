"""Voice messages through the web app: POST voice (transcribe) and POST voice/entry (spoken numbers).

The bot holds no ElevenLabs or Anthropic key: it sends the recording to anwar.os,
which transcribes it with ElevenLabs (the same code as osbot's voice messages) and
answers with the text. Only when the bot's own parser can't read that text
(spoken.read_spoken) does it ask POST voice/entry, where Claude rewrites it into
the bot's entry syntax ("250 кофе") or says it isn't an entry. The recording lives
in memory for one call; neither it nor the text is stored or logged.
"""

from __future__ import annotations

import base64
from typing import Any

import aiohttp

from .api import BudgetApi

# A 5-minute recording takes ElevenLabs a while; the API's usual 20 s is too short.
VOICE_TIMEOUT = aiohttp.ClientTimeout(total=100, connect=5)
ENTRY_TIMEOUT = aiohttp.ClientTimeout(total=45, connect=5)


async def transcribe(api: BudgetApi, audio: bytes, duration: int, mime: str) -> str:
    """The recording's text. Raises ApiError (503 voice_disabled, 413 too_long, 402 monthly_limit, ...) / ApiUnreachable."""
    payload: dict[str, Any] = {"audio": base64.b64encode(audio).decode("ascii"), "mime": mime, "duration": duration}
    data = await api._request("POST", "/voice", payload=payload, timeout=VOICE_TIMEOUT)  # noqa: SLF001 (same package)
    return str((data or {}).get("text") or "").strip()


async def spoken_entry(api: BudgetApi, text: str) -> str | None:
    """The transcript as one entry line ("+25000 зарплата"), or None when it isn't one. Raises ApiError (503 ai_disabled, ...)."""
    data = await api._request("POST", "/voice/entry", payload={"text": text}, timeout=ENTRY_TIMEOUT)  # noqa: SLF001
    entry = (data or {}).get("entry")
    return entry if isinstance(entry, str) and entry.strip() else None
