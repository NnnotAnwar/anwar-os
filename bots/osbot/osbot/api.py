"""Client for the web app's internal API (/api/internal/osbot/*).

The bot never touches the database: everything goes through these signed HTTP
calls, and the web app acts as the site owner with row-level security on.
"""

from __future__ import annotations

import base64
import json
import logging
from datetime import datetime
from typing import Any
from urllib.parse import urlencode

import aiohttp
from yarl import URL

from .signing import signed_headers

log = logging.getLogger(__name__)

PREFIX = "/api/internal/osbot"
TIMEOUT = aiohttp.ClientTimeout(total=20, connect=5)
# One assistant turn: the web app stops it after 150 s (TELEGRAM_TURN_TIMEOUT_MS); wait a little longer.
ASSISTANT_TIMEOUT = aiohttp.ClientTimeout(total=180, connect=5)
# A voice message: the upload plus ElevenLabs transcribing up to 5 minutes of audio.
VOICE_TIMEOUT = aiohttp.ClientTimeout(total=120, connect=5)
# Inline mode: Telegram drops an answer that comes too late, and the owner is typing.
INLINE_TIMEOUT = aiohttp.ClientTimeout(total=8, connect=3)
# One parcel round: a few carriers asked one after another, 8 s each at most.
PARCELS_REFRESH_TIMEOUT = aiohttp.ClientTimeout(total=60, connect=5)
# The price watch run: the app stops starting pages after 30 s, and one page takes at most ~13 s.
PRICES_CHECK_TIMEOUT = aiohttp.ClientTimeout(total=60, connect=5)


class ApiError(Exception):
    """A non-2xx answer. `message` is safe to show to the owner when `status` is 4xx."""

    def __init__(self, status: int, code: str, message: str | None = None):
        super().__init__(f"{status} {code}: {message or ''}".strip())
        self.status = status
        self.code = code
        self.message = message


class ApiUnreachable(Exception):
    """No answer at all: connection refused, DNS, timeout. The app is down or restarting."""


class OsbotApi:
    def __init__(self, base_url: str, secret: str, session: aiohttp.ClientSession | None = None):
        self.base_url = base_url.rstrip("/")
        self._secret = secret
        self._session = session
        self._owns_session = session is None

    async def __aenter__(self) -> OsbotApi:
        return self

    async def __aexit__(self, *exc: object) -> None:
        await self.close()

    async def close(self) -> None:
        if self._owns_session and self._session is not None:
            await self._session.close()
            self._session = None

    def _client(self) -> aiohttp.ClientSession:
        if self._session is None:
            self._session = aiohttp.ClientSession(timeout=TIMEOUT)
        return self._session

    async def _request(
        self, method: str, path: str, *, params: dict[str, Any] | None = None, payload: Any = None, timeout: aiohttp.ClientTimeout | None = None
    ) -> Any:
        path_and_query = PREFIX + path
        if params:
            path_and_query += "?" + urlencode({k: v for k, v in params.items() if v is not None})
        body = "" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        headers = signed_headers(self._secret, method, path_and_query, body)
        if body:
            headers["content-type"] = "application/json"
        # encoded=True: send the path exactly as signed (no re-quoting).
        url = URL(self.base_url + path_and_query, encoded=True)
        try:
            sent = body.encode("utf-8") if body else None
            async with self._client().request(method, url, data=sent, headers=headers, timeout=timeout or TIMEOUT) as resp:
                status = resp.status
                text = await resp.text()
        except (aiohttp.ClientError, TimeoutError, OSError) as exc:
            raise ApiUnreachable(f"{method} {path}: {type(exc).__name__}: {exc}") from exc
        try:
            data = json.loads(text) if text else None
        except ValueError:
            data = None
        if status >= 400:
            code = data.get("error", "error") if isinstance(data, dict) else "error"
            message = data.get("message") if isinstance(data, dict) else None
            raise ApiError(status, code, message)
        return data

    # --- capture -----------------------------------------------------------

    async def capture_targets(self) -> dict[str, Any]:
        """{"default": "note", "targets": [{"kind", "label", "button", "needsUrl"}]}"""
        return await self._request("GET", "/capture/targets")

    async def capture(self, kind: str | None, text: str, url: str | None = None) -> dict[str, Any]:
        payload: dict[str, Any] = {"text": text}
        if kind:
            payload["kind"] = kind
        if url:
            payload["url"] = url
        return await self._request("POST", "/capture", payload=payload)

    async def undo_capture(self, kind: str, item_id: str) -> None:
        """Deletes what `capture` just created (the Undo button)."""
        await self._request("POST", "/capture/undo", payload={"kind": kind, "id": item_id})

    # --- voice messages ------------------------------------------------------------

    async def transcribe(self, audio: bytes, duration: int, mime: str = "audio/ogg") -> dict[str, Any]:
        """A voice message as text (ElevenLabs, on the web app): {"text", "language", "seconds"}.
        Refusals: 503 voice_disabled, 413 too_long, 402 monthly_limit, 429 rate_limited, 502 voice_failed."""
        payload = {"audio": base64.b64encode(audio).decode("ascii"), "mime": mime, "duration": int(duration)}
        return await self._request("POST", "/voice", payload=payload, timeout=VOICE_TIMEOUT)

    # --- the AI assistant (/ask) ---------------------------------------------------

    async def assistant(self, text: str, image: bytes | None = None) -> dict[str, Any]:
        """One turn of the owner's Telegram conversation with the assistant, optionally with one photo
        (JPEG/PNG/WebP/GIF, seen that turn only, never stored):
        {"status", "text", "cards": [{"id", "title", "details", "destructive"}], "results", "notices", "url"}."""
        payload: dict[str, Any] = {"text": text}
        if image is not None:
            payload["image"] = base64.b64encode(image).decode("ascii")
        return await self._request("POST", "/assistant", payload=payload, timeout=ASSISTANT_TIMEOUT)

    async def assistant_decide(self, decision: str, card: str) -> dict[str, Any]:
        """Answers the open confirm cards (decision: approve | reject); `card` is one of their ids. Same answer as `assistant`."""
        return await self._request("POST", "/assistant", payload={"decision": decision, "card": card}, timeout=ASSISTANT_TIMEOUT)

    async def assistant_new(self) -> str | None:
        """Ends the Telegram conversation (the next message starts a new one); its id, or None if there was none."""
        data = await self._request("POST", "/assistant/new")
        return data.get("ended") if isinstance(data, dict) else None

    # --- agenda, tasks and reminders --------------------------------------------

    async def today(self) -> dict[str, Any]:
        return await self._request("GET", "/today")

    async def task_action(self, task_id: str, action: str, due_date: str | None = None) -> dict[str, Any]:
        """action: complete | reopen | postpone | schedule (with due_date, None = no date)."""
        payload: dict[str, Any] = {"id": task_id, "action": action}
        if action == "schedule":
            payload["dueDate"] = due_date
        return await self._request("POST", "/tasks/action", payload=payload)

    async def reminders_due(self, until: datetime) -> list[dict[str, Any]]:
        data = await self._request("GET", "/reminders/due", params={"until": int(until.timestamp() * 1000)})
        return data["reminders"]

    async def ack_reminders(self, keys: list[str]) -> int:
        data = await self._request("POST", "/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    async def task_reminders_due(self) -> list[dict[str, Any]]:
        """Tasks whose time has come, not sent yet: [{"key", "id", "title", "dueDate", "time", "at", "late", "when", "url"}]."""
        data = await self._request("GET", "/tasks/reminders/due")
        return data["items"]

    async def ack_task_reminders(self, keys: list[str]) -> int:
        data = await self._request("POST", "/tasks/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    # --- feedback -------------------------------------------------------------

    async def new_feedback(self) -> list[dict[str, Any]]:
        data = await self._request("GET", "/feedback/new")
        return data["items"]

    async def ack_feedback(self, ids: list[str]) -> int:
        data = await self._request("POST", "/feedback/ack", payload={"ids": ids})
        return int(data["acked"])

    async def feedback_status(self, feedback_id: str, status: str) -> dict[str, Any]:
        """{"id", "status", "previous"}"""
        return await self._request("POST", "/feedback/status", payload={"id": feedback_id, "status": status})

    # --- contact (the public /contact form) -------------------------------------

    async def new_contact(self) -> list[dict[str, Any]]:
        data = await self._request("GET", "/contact/new")
        return data["items"]

    async def ack_contact(self, ids: list[str]) -> int:
        data = await self._request("POST", "/contact/ack", payload={"ids": ids})
        return int(data["acked"])

    async def contact_status(self, contact_id: str, status: str) -> dict[str, Any]:
        """{"id", "status", "previous"}"""
        return await self._request("POST", "/contact/status", payload={"id": contact_id, "status": status})

    # --- the error log (Ops → Errors) ----------------------------------------------

    async def error_status(self, error_id: str, status: str) -> dict[str, Any]:
        """Resolve an error group, or put it back ("open"): {"id", "status", "previous"}."""
        return await self._request("POST", "/errors/status", payload={"id": error_id, "status": status})

    # --- heartbeat ------------------------------------------------------------

    async def heartbeat(self, version: str, started_at: datetime) -> None:
        await self._request("POST", "/heartbeat", payload={"version": version, "startedAt": started_at.isoformat()})

    # --- digests: payment reminders and the weekly review (digest.py) -------------

    async def payments_due(self) -> dict[str, Any]:
        """{"today", "date": tomorrow, "items": [{"key", "title", "amountMinor", "currency", …}], "url"}"""
        return await self._request("GET", "/payments/due")

    async def ack_payments(self, keys: list[str]) -> int:
        data = await self._request("POST", "/payments/ack", payload={"keys": keys})
        return int(data["acked"])

    async def weekly(self, date: str | None = None) -> dict[str, Any]:
        """The review of the week containing `date` (YYYY-MM-DD, default today), with "delivered"."""
        return await self._request("GET", "/weekly", params={"date": date} if date else None)

    async def ack_weekly(self, week: str) -> int:
        """`week` is the reviewed week's Monday (the review's week.key)."""
        data = await self._request("POST", "/weekly/ack", payload={"week": week})
        return int(data["acked"])

    # --- the monthly report (monthly.py) ------------------------------------------------

    async def monthly(self, month: str | None = None) -> dict[str, Any]:
        """The report of `month` (YYYY-MM, default this month so far), with "delivered"."""
        return await self._request("GET", "/monthly", params={"month": month} if month else None)

    async def monthly_pdf(self, month: str) -> dict[str, Any]:
        """Files the month's PDF under Files → Reports: {"saved", "fileId", "name", "url"}."""
        return await self._request("POST", "/monthly/pdf", payload={"month": month})

    async def ack_monthly(self, month: str) -> int:
        data = await self._request("POST", "/monthly/ack", payload={"month": month})
        return int(data["acked"])

    # --- habits (habits.py) -------------------------------------------------------

    async def habits(self, date: str | None = None) -> dict[str, Any]:
        """The /habits card for `date` (YYYY-MM-DD, default today):
        {"date", "today", "label", "habits": [{"id", "name", "emoji", "done", "current"}], "done", "total", "url"}"""
        return await self._request("GET", "/habits", params={"date": date} if date else None)

    async def toggle_habit(self, habit_id: str, date: str | None = None) -> dict[str, Any]:
        """Flips one habit for `date` (default today); returns {"toggled": {"id", "done", "name"}, …that day's card}."""
        payload: dict[str, Any] = {"id": habit_id}
        if date:
            payload["date"] = date
        return await self._request("POST", "/habits/toggle", payload=payload)

    async def habit_nudges(self) -> dict[str, Any]:
        """{"date", "reminders": [{"id", "name", "emoji", "time"}], "evening": {"time", "habits"} | None, "url"}"""
        return await self._request("GET", "/habits/nudges")

    async def ack_habit_nudges(self, date: str, reminders: list[str], evening: bool) -> int:
        data = await self._request("POST", "/habits/nudges/ack", payload={"date": date, "reminders": reminders, "evening": evening})
        return int(data["acked"])

    # --- search (/find) -------------------------------------------------------------

    async def find(self, query: str) -> dict[str, Any]:
        """The app's global search: {"query", "items": [{"module", "moduleName", "title", "meta", "url"}], "more", "failed"}."""
        return await self._request("GET", "/search", params={"q": query})

    async def inline(self, query: str) -> dict[str, Any]:
        """Inline mode (inline.py): {"query", "items": [{"id", "kind", "title", "description", "url", "text", "cut",
        "thumbnail"}], "failed"}. An empty query gets the defaults (recent links, published writing, /now)."""
        return await self._request("GET", "/inline", params={"q": query} if query else None, timeout=INLINE_TIMEOUT)

    # --- goals (goals.py) -----------------------------------------------------------

    async def goals(self) -> dict[str, Any]:
        """This year's active goals: {"year", "yearPercent", "goals": [{"id", "title", "label", "percent",
        "pace", "measurable", "current", "target", "unit", "url"}], "total", "url"}"""
        return await self._request("GET", "/goals")

    async def goal_log(self, goal_id: str, by: float = 1) -> dict[str, Any]:
        """Adds `by` to a measurable goal; returns {"goal", …the card}. 404 gone when it was deleted."""
        return await self._request("POST", "/goals/log", payload={"id": goal_id, "by": by})

    async def goal_set(self, goal_id: str, value: float) -> dict[str, Any]:
        """Sets where a measurable goal stands now; returns {"goal", …the card}."""
        return await self._request("POST", "/goals/set", payload={"id": goal_id, "value": value})

    # --- books & films (media.py) -------------------------------------------------------

    async def media(self) -> dict[str, Any]:
        """In progress: {"items": [{"id", "kind", "emoji", "title", "creator", "label", "percent", "currentPage",
        "totalPages", "next", "rating", "url"}], "total", "year", "url"}"""
        return await self._request("GET", "/media")

    async def media_progress(
        self, item_id: str, *, page: int | None = None, total_pages: int | None = None, next_episode: bool = False
    ) -> dict[str, Any]:
        """Logs the page of a book (optionally its page count) or the next episode of a series; returns
        {"item", …the card}. 404 gone when it was deleted."""
        payload: dict[str, Any] = {"id": item_id}
        if next_episode:
            payload["nextEpisode"] = True
        else:
            payload["page"] = page
            if total_pages is not None:
                payload["totalPages"] = total_pages
        return await self._request("POST", "/media/progress", payload=payload)

    async def media_done(self, item_id: str, rating: int | None = None) -> dict[str, Any]:
        """Marks it done today with a 1–5 rating (None: not rated); returns {"item", …the card}."""
        return await self._request("POST", "/media/done", payload={"id": item_id, "rating": rating})

    # --- the morning brief (brief.py) ------------------------------------------------

    async def brief(self) -> dict[str, Any]:
        """Today's brief: {"date", "label", "events", "tasks", "tasksToday", "overdue", "habits", "money", "payments", "clear", "url", …}"""
        return await self._request("GET", "/brief")

    async def closing(self) -> dict[str, Any]:
        """The closing checklist as it stands: {"date", "label", "shift", "ready", "hint", "items": [{"line", "text", "done"}], "done", "total", "url"}."""
        return await self._request("GET", "/closing")

    async def closing_due(self) -> dict[str, Any]:
        """{"due", "date", "card"}: the fresh list only when it should go out now (22:20 on a work day, once)."""
        return await self._request("GET", "/closing/due")

    async def ack_closing(self, date: str) -> int:
        """Records the list for `date` as sent; the web app also clears the note's ticks."""
        data = await self._request("POST", "/closing/ack", payload={"date": date})
        return int(data["acked"])

    async def toggle_closing(self, line: int, date: str | None = None) -> dict[str, Any]:
        """Ticks or unticks the item on note line `line`; returns the list (409 when the note changed)."""
        payload: dict[str, Any] = {"line": line}
        if date:
            payload["date"] = date
        return await self._request("POST", "/closing/toggle", payload=payload)

    async def reset_closing(self, date: str | None = None) -> dict[str, Any]:
        """↺ Start over: clears every tick in the note; returns the list."""
        return await self._request("POST", "/closing/reset", payload={"date": date} if date else {})

    async def brief_due(self) -> dict[str, Any]:
        """{"due", "date", "time", "brief"}: the brief only when it should go out now (the owner's time, not sent, not too late)."""
        return await self._request("GET", "/brief/due")

    async def ack_brief(self, date: str) -> int:
        """`date` is brief/due's "date" (the day the brief was scheduled for)."""
        data = await self._request("POST", "/brief/ack", payload={"date": date})
        return int(data["acked"])

    # --- the journal (journal.py) ------------------------------------------------------

    async def journal(self, date: str | None = None) -> dict[str, Any]:
        """The question card for `date` (default today): {"date", "today", "label", "short", "entry": {"mood", "text"} | None, "url"}"""
        return await self._request("GET", "/journal", params={"date": date} if date else None)

    async def journal_save(self, date: str, *, mood: int | None | object = ..., text: str | None = None) -> dict[str, Any]:
        """Sets the day's mood (None clears it) and/or line; what is left out keeps its value.
        Returns the card plus "previous" ({"mood", "text"} | None), for Undo."""
        payload: dict[str, Any] = {"date": date}
        if mood is not ...:
            payload["mood"] = mood
        if text is not None:
            payload["text"] = text
        return await self._request("POST", "/journal/save", payload=payload)

    async def journal_due(self) -> dict[str, Any]:
        """{"due", "date", "time", "card"}: the evening question, only when it should go out now."""
        return await self._request("GET", "/journal/due")

    async def ack_journal(self, date: str) -> int:
        data = await self._request("POST", "/journal/ack", payload={"date": date})
        return int(data["acked"])

    # --- documents (documents.py) -------------------------------------------------------

    async def documents_due(self) -> dict[str, Any]:
        """Expiry reminder cards due now: {"today", "time", "reminderTime", "items": [{"id", "name", "kind",
        "kindLabel", "emoji", "expiresOn", "dateLabel", "daysLeft", "stage", "late", "dueOn", "dueLabel",
        "snoozed", "keys", "url", "renewUrl"}], "url"}"""
        return await self._request("GET", "/documents/reminders/due")

    async def ack_documents(self, keys: list[str]) -> int:
        data = await self._request("POST", "/documents/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    async def snooze_document(self, document_id: str) -> dict[str, Any]:
        """Remind tomorrow: {"id", "name", "snoozedUntil", "label", "time"}."""
        return await self._request("POST", "/documents/snooze", payload={"id": document_id})

    # --- people (people.py) ---------------------------------------------------------------

    async def birthdays_due(self) -> dict[str, Any]:
        """Birthday cards due now: {"today", "time", "reminderTime", "items": [{"id", "name", "date", "dateLabel",
        "stage", "daysLeft", "age", "late", "gifts": [{"idea", "url", "price"}], "giftsMore", "key", "url"}], "url"}"""
        return await self._request("GET", "/people/birthdays/due")

    async def ack_birthdays(self, keys: list[str]) -> int:
        data = await self._request("POST", "/people/birthdays/ack", payload={"keys": keys})
        return int(data["acked"])

    async def people_nudge_due(self) -> dict[str, Any]:
        """The Saturday nudge: {"due", "week", "time", "people": [{"id", "name", "last", "cadence", "overdueDays", "url"}], "total", "url"}"""
        return await self._request("GET", "/people/nudge/due")

    async def ack_people_nudge(self, week: str) -> int:
        data = await self._request("POST", "/people/nudge/ack", payload={"week": week})
        return int(data["acked"])

    async def people_talked(self, person_id: str, note: str = "") -> dict[str, Any]:
        """💬 Talked today: {"id", "name", "added", "last"}."""
        return await self._request("POST", "/people/talked", payload={"id": person_id, "note": note})

    async def people(self, query: str | None = None) -> dict[str, Any]:
        """/people [name]: {"kind": "person", "person": {…}} for one match, {"kind": "matches", "people": [{"id", "name",
        "meta", "url"}], "more"} for several, or without a name {"kind": "overview", "birthdays", "overdue", "total"}."""
        return await self._request("GET", "/people", params={"q": query} if query else None)

    async def person(self, person_id: str) -> dict[str, Any]:
        """One person's /people card: {"kind": "person", "person": {…}}."""
        return await self._request("GET", "/people/card", params={"id": person_id})

    # --- maintenance (maintenance.py) -----------------------------------------------------

    async def maintenance_due(self) -> dict[str, Any]:
        """Reminder cards due now: {"today", "time", "reminderTime", "items": [{"id", "title", "category",
        "categoryLabel", "emoji", "dueOn", "dateLabel", "daysLeft", "stage", "late", "sendLabel",
        "scheduleLabel", "once", "notes", "key", "url"}], "url"}"""
        return await self._request("GET", "/maintenance/reminders/due")

    async def ack_maintenance(self, keys: list[str]) -> int:
        data = await self._request("POST", "/maintenance/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    async def maintenance_done(self, item_id: str) -> dict[str, Any]:
        """✓ Done today: {"id", "title", "logId", "nextDueOn", "nextLabel", "url"}."""
        return await self._request("POST", "/maintenance/done", payload={"id": item_id})

    async def maintenance_snooze(self, item_id: str, period: str) -> dict[str, Any]:
        """⏰ a "week" or a "month": {"id", "title", "until", "label", "time"}."""
        return await self._request("POST", "/maintenance/snooze", payload={"id": item_id, "period": period})

    async def maintenance_undo(self, log_id: str) -> dict[str, Any]:
        """↩ Undo of ✓ Done: {"id", "title", "dueOn"}."""
        return await self._request("POST", "/maintenance/undo", payload={"logId": log_id})

    # --- lent & borrowed (loans.py) -------------------------------------------------------

    async def loans_due(self) -> dict[str, Any]:
        """Reminder cards due now: {"today", "time", "reminderTime", "items": [{"id", "direction", "title",
        "name", "sinceLabel", "daysOut", "expectedLabel", "overdueDays", "late", "sendLabel", "balance",
        "note", "key", "url"}], "url"}"""
        return await self._request("GET", "/loans/reminders/due")

    async def ack_loans(self, keys: list[str]) -> int:
        data = await self._request("POST", "/loans/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    async def loan_returned(self, loan_id: str) -> dict[str, Any]:
        """✓ Returned today: {"id", "title", "name", "closedOn", "label", "url"}."""
        return await self._request("POST", "/loans/returned", payload={"id": loan_id})

    async def loan_reopen(self, loan_id: str) -> dict[str, Any]:
        """↩ Undo of ✓ Returned: {"id", "title", "name", "url"}."""
        return await self._request("POST", "/loans/reopen", payload={"id": loan_id})

    async def loan_snooze(self, loan_id: str) -> dict[str, Any]:
        """⏰ 1 week: {"id", "title", "until", "label", "time"}."""
        return await self._request("POST", "/loans/snooze", payload={"id": loan_id})

    # --- parcels (parcels.py) -------------------------------------------------------------

    async def parcels_refresh(self) -> dict[str, Any]:
        """Checks the parcels whose next check has come, with their carriers: {"due", "checked", "changed"}."""
        return await self._request("POST", "/parcels/refresh", payload={}, timeout=PARCELS_REFRESH_TIMEOUT)

    async def parcels_due(self) -> dict[str, Any]:
        """Status changes not announced yet: {"items": [{"id", "key", "title", "carrierLabel", "numberLabel",
        "status", "statusLabel", "line", "detail", "trackUrl", "url", "open"}]}"""
        return await self._request("GET", "/parcels/updates/due")

    async def ack_parcels(self, keys: list[str]) -> int:
        data = await self._request("POST", "/parcels/updates/ack", payload={"keys": keys})
        return int(data["acked"])

    async def parcel_picked_up(self, parcel_id: str) -> dict[str, Any]:
        """✓ Picked up: the parcel, now delivered and archived."""
        return await self._request("POST", "/parcels/picked-up", payload={"id": parcel_id})

    async def parcels(self) -> dict[str, Any]:
        """/parcels: {"items": [parcel as in parcels_due, without "key"], "url"}, ready for pickup first."""
        return await self._request("GET", "/parcels")

    # --- warranties (warranties.py) -------------------------------------------------------

    async def warranties_due(self) -> dict[str, Any]:
        """"Warranty ends soon" cards due now: {"today", "time", "reminderTime", "items": [{"id", "name", "shop",
        "endsOn", "dateLabel", "daysLeft", "stage", "late", "sendLabel", "purchaseLabel", "receiptUrl", "key",
        "url"}], "url"}"""
        return await self._request("GET", "/warranties/reminders/due")

    async def ack_warranties(self, keys: list[str]) -> int:
        data = await self._request("POST", "/warranties/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    async def warranties(self, query: str | None = None) -> dict[str, Any]:
        """/warranty [name]: {"kind": "item", "item": {…}} for one match, {"kind": "matches", "items": [{"id", "name",
        "meta", "url"}], "more"}, {"kind": "none"}, or without a name {"kind": "overview", "items", "active", "ending"}."""
        return await self._request("GET", "/warranties", params={"q": query} if query else None)

    async def warranty(self, item_id: str) -> dict[str, Any]:
        """One purchase's /warranty card: {"kind": "item", "item": {"id", "name", "shop", "purchaseLabel", "endsLabel",
        "periodLabel", "tone", "statusLabel", "statusDetail", "serialNumber", "receiptUrl", "otherFiles", "url"}}."""
        return await self._request("GET", "/warranties/card", params={"id": item_id})

    # --- price watch (prices.py) ----------------------------------------------------------

    async def prices_check(self) -> dict[str, Any]:
        """The background run: checks a few due product pages (one per shop, at most ~30 s of
        work on the app's side): {"checked", "due"}."""
        return await self._request("POST", "/prices/check", payload={}, timeout=PRICES_CHECK_TIMEOUT)

    async def prices_alerts_due(self) -> dict[str, Any]:
        """Alert cards not sent yet: {"items": [{"id", "key", "reason": "drop" | "target" | "stock", "title",
        "shop", "priceLabel", "deltaLabel", "lowest", "targetLabel", "url", "appUrl"}]}"""
        return await self._request("GET", "/prices/alerts/due")

    async def ack_prices(self, keys: list[str]) -> int:
        data = await self._request("POST", "/prices/alerts/ack", payload={"keys": keys})
        return int(data["acked"])

    # --- rain and air alerts (weather_alerts.py) ------------------------------------------

    async def weather_alerts_due(self) -> dict[str, Any]:
        """Alerts due now, not sent yet: {"today", "time", "place", "alerts": [{"key", "kind": "rain" | "air",
        "emoji", "title", "detail", "note"}], "url"} (url = the Weather page)."""
        return await self._request("GET", "/weather/alerts/due")

    async def ack_weather_alerts(self, keys: list[str]) -> int:
        data = await self._request("POST", "/weather/alerts/ack", payload={"keys": keys})
        return int(data["acked"])

    async def weather_alerts_mute(self) -> dict[str, Any]:
        """🔕 Mute today: {"mutedOn", "label"}."""
        return await self._request("POST", "/weather/alerts/mute", payload={})

    async def prices_stop(self, watch_id: str) -> dict[str, Any]:
        """⏸ Stop watching: {"id", "title", "active", "url", "appUrl"}."""
        return await self._request("POST", "/prices/stop", payload={"id": watch_id})

    async def prices_resume(self, watch_id: str) -> dict[str, Any]:
        """▶ Resume: {"id", "title", "active", "url", "appUrl"}."""
        return await self._request("POST", "/prices/resume", payload={"id": watch_id})

    # --- trips (trips.py) -----------------------------------------------------------------

    async def trips_due(self) -> dict[str, Any]:
        """"You leave tomorrow" cards due now: {"today", "time", "reminderTime", "items": [{"id", "name",
        "destinations", "startsOn", "dateLabel", "late", "packing": {"packed", "total"}, "first": {"emoji",
        "title", "day", "dayLabel", "time", "address", "bookingRef"} | None, "documents": [{"name", "tone",
        "message"}], "key", "url"}], "url"}"""
        return await self._request("GET", "/trips/reminders/due")

    async def ack_trips(self, keys: list[str]) -> int:
        data = await self._request("POST", "/trips/reminders/ack", payload={"keys": keys})
        return int(data["acked"])

    # --- transport (transport.py) ---------------------------------------------------------

    async def transport(self, *, stop: str | None = None, query: str | None = None, platform: str | None = None) -> dict[str, Any]:
        """/bus: the saved stops' boards, one saved stop (`stop`), any stop by name (`query`) or by one of its
        platforms (`platform`, a match button). {"kind": "boards", "view": "all" | "stop" | "lookup", "boards": [{"id",
        "platform", "title", "subtitle", "departures": [{"line", "mode", "emoji", "headsign", "when", "delay", "text"}],
        "notices", "unavailable"}], "stops": [{"id", "title"}], "time", "url"}, {"kind": "matches", "query", "matches":
        [{"platform", "name", "detail"}], "url"} or {"kind": "none", "url"}.
        Refusals: 503 transport_disabled (no GOLEMIO_API_KEY), 502 transport_unavailable (the stop search is down)."""
        # Only what's set: an empty query would leave a bare "?" on the signed path.
        params = {k: v for k, v in {"stop": stop, "q": query, "platform": platform}.items() if v}
        return await self._request("GET", "/transport", params=params or None)
