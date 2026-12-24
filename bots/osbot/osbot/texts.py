"""Message texts, all HTML (the Bot sends with parse_mode=HTML).

Conventions: a bold title line with one leading emoji, details in italics,
anything people wrote escaped with `esc`. Callback answers (toasts) are plain
text and live here too, as constants.
"""

from __future__ import annotations

import re
from datetime import UTC, date, datetime, timedelta
from typing import Any

from .fmt import day_label, esc, human_day, iso_day, local, parse_instant, plural, stamp, today_local, truncate
from .tg import fit, shown_length

# --- the bot itself -----------------------------------------------------------

NOT_OWNER = "Sorry, this is a private bot."

SHORT_DESCRIPTION = "Private assistant for anwar.os: quick capture, today's agenda and reminders."
DESCRIPTION = (
    "osbot is the private assistant of anwar.os.\n\n"
    "Send or forward anything to save it to the Inbox, tasks, notes, links, ideas or the calendar. "
    "/today shows the calendar and due tasks. Calendar and task reminders and new feedback arrive here.\n\n"
    "Only the owner of anwar.os can use it."
)

# Reply keyboard (the persistent main menu) labels; handlers match them exactly.
MENU_TODAY = "📅 Today"
MENU_TASK = "➕ Task"
MENU_HELP = "❓ Help"
PLACEHOLDER = "Type or forward anything to save it…"

WELCOME = (
    "👋 <b>Hi, I'm osbot, your anwar.os assistant.</b>\n\n"
    "📥 Send or forward me anything and pick where it goes: Inbox, task, note, link, idea or event.\n"
    "📅 <b>Today</b> shows your calendar and due tasks.\n"
    "⏰ Calendar and task reminders and new feedback arrive here on their own.\n\n"
    "The menu below has the shortcuts; /help lists every command."
)

# Under /start, above the Today Mini App button.
MINI_APP_LINE = "📱 Today as an app: tasks, calendar, habits and goals in one screen."

HELP = (
    "<b>osbot</b> · what I can do\n\n"
    "<b>Capture</b>\n"
    "Send or forward anything (text, a link, a captioned photo) and tap where it goes.\n"
    "🎙 A voice message is turned into text and saved to the Inbox (up to 5 minutes); ↩ Undo offers the other places.\n"
    "/task <i>text</i> · add a task; dates work: <code>/task Call the bank tomorrow 10:00 !high</code>\n"
    "/event <i>text</i> · add to the calendar: <code>/event Dentist tue 14-15:30</code>\n"
    "/note, /idea, /link <i>text</i> · save straight there\n"
    "/save <i>text</i> · save to the Inbox\n"
    "/lent, /borrowed <i>who what</i> · note something lent or borrowed: <code>/lent Petr drill</code>, <code>/borrowed Anna 500 czk</code>\n"
    "/parcel <i>number label</i> · track a parcel: <code>/parcel Z 123 4567 890 Headphones</code>; "
    "a forwarded shipping email or SMS offers 📦 Parcel too\n"
    "/watch <i>link</i> [<i>price</i>] · watch a product's price; with a price, only alert at or below it: "
    "<code>/watch https://www.datart.cz/… 7500</code>\n"
    "<i>Any of these without text asks for it.</i>\n\n"
    "<b>Ask</b>\n"
    "/ask <i>question</i> · ask the AI assistant about your tasks, calendar, money and notes, or have it add things; "
    "every change waits for your ✅ Confirm. Same chat as in the app; /new starts a fresh one. "
    "Plain messages still go to capture. A voice message captioned /ask, or sent as the answer to /ask, goes to the assistant. "
    "So does a photo (a receipt, a screenshot), with its caption as the question; it isn't kept.\n\n"
    "<b>Find</b>\n"
    "/find <i>text</i> · search notes, tasks, links, files, ideas and the rest; a number opens the result in the app\n\n"
    "<b>Plan</b>\n"
    "/today · calendar, due tasks and new feedback, with Done and Tomorrow buttons\n"
    "/brief · the morning brief: calendar, tasks, habits, money and payments in one card\n"
    "/week · the week in review: tasks, next week's calendar, spending, payments\n"
    "/month · this month's report; <code>/month last</code> or <code>/month 2026-10</code> for another\n"
    "/habits · today's habits; tap one to tick it off\n"
    "/goals · this year's goals with progress; +1 or Set… logs a step\n"
    "/reading · books, films and series in progress; Page…, +1 ep, and ✓ Done with a rating\n"
    "/journal · how was today? A face and one line\n"
    "/closing · the closing checklist (the note «Закрытие смены»)\n"
    "/people <i>name</i> · someone's birthday, how to reach them and gift ideas; alone: birthdays soon and who to call\n"
    "/warranty <i>name</i> · a purchase's warranty: until when, and its receipt; alone: what's covered, ending soonest first\n"
    "/bus · next trams, buses and metro from your saved Prague stops, with 🔄 Refresh; <code>/bus Anděl</code> looks up any stop (also /tram)\n"
    "/parcels · parcels on the way and waiting for pickup, with ✓ Picked up\n\n"
    "<b>Notifications</b>\n"
    "⏰ Calendar reminders, with snooze\n"
    "✅ Tasks with a time, at that time: Done, Tomorrow or snooze\n"
    "💬 New feedback from the site, with Mark read\n"
    "✉️ Job offers and projects from the contact form, with Replied and Archive\n"
    "💳 Recurring payments, the day before they charge\n"
    "🗓 The week in review, Sundays at 19:00\n"
    "📊 Last month's report with its PDF, on the 1st at 10:00\n"
    "☀️ The morning brief, at 08:00 unless changed in Settings → Telegram (with the next departures from your first stop)\n"
    "🌙 How was today? in the evening, until the day has a mood (set in Journal)\n"
    "🧹 The closing checklist at 22:20 on a work day (a Work event in the calendar)\n"
    "🌱 Habit reminders and the evening nudge, when set in the app\n"
    "🪪 Documents about to expire (passport, residence permit…), at 10:00 on their reminder days\n"
    "🎂 Birthdays 3 days ahead and on the day at 10:00, with your gift ideas\n"
    "👋 Time to catch up, Saturdays at 11:00, when someone is past how often you want to talk\n"
    "🔧 Maintenance coming due (STK, boiler service, tax return…), with ✓ Done and ⏰ Snooze\n"
    "🛡 Warranties ending in 30 and 7 days, at 10:00, with the receipt\n"
    "🤝 Something lent or borrowed that should be back by now, at 10:00, with ✓ Returned and ⏰ 1 week\n"
    "🧳 The evening before a trip: packing, the first thing on the plan and document warnings\n"
    "📦 A parcel's status changed (on the way, ready for pickup, delivered), with ↗ Track and ✓ Picked up\n"
    "🏷 A watched price drops, falls below your price or is back in stock, with ⏸ Stop watching\n"
    "🌧 Rain, snow or a storm about to start (~30 min ahead), and 😷 bad air, in your alert windows (set on the Weather page), with 🔕 Mute today"
)

UNKNOWN_COMMAND = "<b>I don't know that command.</b>\n/help lists what I can do."
NOTHING_TO_SAVE = (
    "🤷 <b>Nothing to save here</b>\n"
    "I can save text, links and captions. Add a caption to a photo or file, or send the text."
)
ASK_TARGET = "<b>Save this to…</b>"

# --- voice messages -----------------------------------------------------------

VOICE_MAX_SECONDS = 5 * 60  # keep in step with VOICE_MAX_SECONDS in src/lib/elevenlabs.ts
VOICE_HEADER = "🎙 Heard"
VOICE_TOO_LONG = "🎙 <b>That's too long</b>\nVoice messages can be up to 5 minutes."
VOICE_EMPTY = "🎙 <b>I couldn't make out any words</b>\nTry again a little closer to the phone."
VOICE_ASK_BUTTON = "🤖 Ask the assistant instead"


# Telegram allows 4096 characters a message; five minutes of fast speech can run
# past that. The card shows the start, the Inbox and the assistant get it all.
HEARD_MAX = 3900


def heard_text(transcript: str) -> str:
    """What was heard, shown under the voice message (the save card replies to it)."""
    if len(transcript) > HEARD_MAX:
        transcript = transcript[:HEARD_MAX].rstrip() + "…"
    return f"<b>{VOICE_HEADER}</b>\n{esc(transcript)}"


def voice_transcript(text: str | None) -> str | None:
    """The transcript back from a heard_text message (as Telegram returns it: plain text), or None."""
    head, _, body = (text or "").partition("\n")
    return body.strip() or None if head.strip() == VOICE_HEADER else None


def voice_refusal(code: str, message: str | None) -> str | None:
    """The web app's voice refusals as one short message, or None for any other error."""
    if code == "voice_disabled":
        return "🎙 Voice messages are off: add ELEVENLABS_API_KEY on the server."
    if code == "too_long":
        return VOICE_TOO_LONG
    if code == "monthly_limit":
        return f"💸 <b>This month's voice minutes are used up</b>\n{esc(message or '')}".rstrip()
    if code == "rate_limited":
        return f"⏳ <b>Slow down a little</b>\n{esc(message or '')}".rstrip()
    if code == "voice_failed":
        return f"🎙 <b>Couldn't transcribe that</b>\n{esc(message or '')}".rstrip()
    return None

# Toasts (plain text, ≤ 200 characters).
GONE = "The original message is gone. Send it again."
STALE = "This button has expired. Send /today for a fresh one."
TOO_OLD = "This message is too old to change."
UNDO_TOO_LATE = "Too late to undo here. Open it in the app instead."
CANT_SNOOZE = "I can't snooze this one any more (I was restarted). Open the calendar instead."
CANT_SNOOZE_TASK = "I can't snooze this one any more (I was restarted). Open the task in the app instead."
CANCELLED = "Not saved."
SOMETHING_WRONG = "Something went wrong on my side. Try again?"

KIND_EMOJI = {
    "inbox": "📥",
    "task": "✅",
    "note": "📝",
    "link": "🔗",
    "idea": "💡",
    "event": "📅",
    "book": "📖",
    "film": "🎬",
    # Lent & borrowed (loans.py): the capture buttons read "🤝 Lent" and "↩ Borrowed".
    "lent": "🤝",
    "borrowed": "↩",
    "parcel": "📦",
    "price": "🏷",
    # Inline mode (inline.py): a published note, a public project, a public page (/cv, /now).
    "article": "📰",
    "project": "🗂",
    "page": "🌐",
}


def kind_emoji(kind: str) -> str:
    return KIND_EMOJI.get(kind, "📌")


# --- prompts for commands sent without text -----------------------------------
# A prompt goes out with ForceReply; the owner's reply comes back with the
# prompt as reply_to_message, and its first line says what to save it as. No
# state is kept, so a prompt still works after a restart.

PROMPTS: dict[str, tuple[str, str, str]] = {
    # key: (title line, question, input placeholder)
    "task": ("✅ New task", "What needs doing? Dates work: “Call the bank tomorrow 10:00 !high”.", "Task"),
    "note": ("📝 New note", "What should it say? The first line becomes the title.", "Note"),
    "link": ("🔗 New link", "Send the address, with a note if you like.", "https://…"),
    "idea": ("💡 New idea", "What's the idea?", "Idea"),
    "event": ("📅 New event", "What and when? “Dentist tue 14:00”, “Gym 22.12 18-19:30”.", "Event"),
    "save": ("📥 Save to Inbox", "What should I save?", "Anything"),
    "lent": ("🤝 Lent", "To whom, and what? “Petr drill”, “Anna 500 czk”.", "Petr drill"),
    "borrowed": ("↩ Borrowed", "From whom, and what? “Anna 500 czk”, “Petr ladder”.", "Anna 500 czk"),
    "parcel": ("📦 New parcel", "Send the tracking number, and what's inside if you like: “Z 123 4567 890 Headphones”.", "Tracking number"),
    "watch": ("🏷 Watch a price", "Send the product's link, with your target price after it if you like: “https://www.datart.cz/… 7500”.", "https://…"),
}


def prompt_text(key: str) -> str:
    title, question, _ = PROMPTS[key]
    return f"<b>{esc(title)}</b>\n{esc(question)}"


def prompt_key(text: str | None) -> str | None:
    """Which prompt a message is (by its first line), if any."""
    first = (text or "").split("\n", 1)[0].strip()
    return next((key for key, (title, _, _) in PROMPTS.items() if title == first), None)


# --- capture --------------------------------------------------------------------


def saved_text(result: dict[str, Any], label: str | None = None) -> str:
    """✅ Task added / 📝 Note saved / 📥 Saved to Inbox, then the title (and a price watch's price and shop).
    An event is one line: 📅 <b>Dentist</b> · Tue 22 Dec · 14:00–15:00."""
    kind = str(result.get("kind") or "item")
    title = esc(truncate(str(result.get("title") or ""), 200))
    if kind == "event" and result.get("when") and title:
        return f"{kind_emoji(kind)} <b>{title}</b> · {esc(str(result['when']))}"
    if kind == "price":
        head = "Already watching" if result.get("duplicate") else "Watching the price"
    elif result.get("duplicate"):
        head = "Already saved"
    else:
        head = {"inbox": "Saved to Inbox", "task": "Task added", "lent": "Lent out", "borrowed": "Borrowed"}.get(kind) or f"{label or kind.capitalize()} saved"
    text = f"{kind_emoji(kind)} <b>{head}</b>\n{title}" if title else f"{kind_emoji(kind)} <b>{head}</b>"
    # A price watch: "7 990 Kč · Alza" or "Price unavailable — check manually · IKEA".
    detail = str(result.get("detail") or "").strip()
    return f"{text}\n<i>{esc(truncate(detail, 200))}</i>" if detail and title else text


def removed_text(title: str | None = None, *, offer_again: bool = False) -> str:
    if offer_again:
        return "↩ <b>Removed.</b> Save it somewhere else?"
    return f"↩ <b>Removed</b>\n<s>{esc(title)}</s>" if title else "↩ <b>Removed</b>"


def saved_title(message_text: str | None) -> str | None:
    """The title line of a saved_text message (its second line; an event card's one line), for removed_text."""
    lines = (message_text or "").split("\n")
    event = kind_emoji("event") + " "
    if len(lines) == 1 and lines[0].startswith(event):
        return lines[0].removeprefix(event).strip() or None
    return lines[1].strip() if len(lines) > 1 and lines[1].strip() else None


# --- reminders ------------------------------------------------------------------


def relative(start: datetime, now: datetime, *, all_day: bool = False) -> str:
    """"in 30 min", "in 2 h 15 min", "tomorrow", "now", "started 5 min ago"."""
    minutes = round((start - now).total_seconds() / 60)
    if all_day:
        # By the calendar, not by hours: "15 min before" an all-day event fires at 23:45 the day before.
        days = max(0, (local(start).date() - local(now).date()).days)
        return "today" if days == 0 else "tomorrow" if days == 1 else f"in {days} days"
    if minutes < -1:
        return f"started {-minutes} min ago" if minutes > -60 else "started"
    if minutes <= 1:
        return "now"
    if minutes < 60:
        return f"in {minutes} min"
    if minutes < 24 * 60:
        hours, rest = divmod(minutes, 60)
        return f"in {hours} h {rest} min" if rest else f"in {hours} h"
    return f"in {plural(round(minutes / 1440), 'day')}"


def reminder_text(reminder: dict[str, Any], now: datetime, *, footer: str | None = None) -> str:
    """⏰ <b>Dentist</b> in 30 min · 14:00, then 📍 the place and an optional italic footer.

    The first line reads well as a lock-screen notification on its own.
    """
    when = relative(parse_instant(reminder["start"]), now, all_day=bool(reminder.get("allDay")))
    lines = [f"⏰ <b>{esc(reminder['title'])}</b> {when} · {esc(reminder['when'])}"]
    if reminder.get("location"):
        lines.append(f"📍 {esc(reminder['location'])}")
    if footer:
        lines.append(f"<i>{esc(footer)}</i>")
    return "\n".join(lines)


# --- /today ---------------------------------------------------------------------

PAGE_SIZE = 5
# Keeps /today well under Telegram's 4096 characters on a packed day.
MAX_EVENTS = 12


def pages(count: int) -> int:
    return max(1, -(-count // PAGE_SIZE))


def _task_meta(task: dict[str, Any], today: date) -> str:
    due = iso_day(task.get("dueDate"))
    time = task.get("time") or task.get("dueTime")
    if task.get("overdue"):
        return f"overdue · {human_day(due, today)}" if due else "overdue"
    if due and due != today:
        return human_day(due, today) + (f" {time}" if time else "")
    return time or ""


def today_text(data: dict[str, Any], now: datetime | None = None, page: int = 0) -> str:
    now = now or datetime.now(UTC)
    today = today_local(now)
    lines = [f"📅 <b>{esc(data['date'])}</b>", "", "<b>Calendar</b>"]

    events = data.get("events") or []
    if not events:
        lines.append("<i>Nothing in the calendar.</i>")
    shown = events[:MAX_EVENTS]
    width = max((len(e["time"]) for e in shown), default=0)
    for event in shown:
        row = f"<code>{esc(event['time'].ljust(width))}</code>  {esc(truncate(event['title'], 80))}"
        if event.get("location"):
            row += f" · <i>{esc(truncate(event['location'], 40))}</i>"
        lines.append(row)
    if len(events) > MAX_EVENTS:
        lines.append(f"<i>+{len(events) - MAX_EVENTS} more in the calendar</i>")

    tasks = data.get("tasks") or []
    total = max(int(data.get("tasksTotal") or 0), len(tasks))
    lines += ["", f"<b>Tasks</b> · {total} due" if total else "<b>Tasks</b>"]
    if not tasks:
        lines.append("<i>Nothing due. Add one with /task.</i>")
    page = min(max(page, 0), pages(len(tasks)) - 1)
    first = page * PAGE_SIZE
    for n, task in enumerate(tasks[first : first + PAGE_SIZE], start=first + 1):
        meta = _task_meta(task, today)
        lines.append(f"<b>{n}.</b> {esc(truncate(task['title'], 70))}" + (f" · <i>{esc(meta)}</i>" if meta else ""))
    if tasks and total > len(tasks):
        lines.append(f"<i>+{total - len(tasks)} more in the app</i>")
    if tasks:
        lines.append("<i>Tap a number to open a task.</i>")

    new_feedback = int(data.get("newFeedback") or 0)
    if new_feedback:
        lines += ["", f"💬 {plural(new_feedback, 'new feedback message')}"]
    return "\n".join(lines)


def task_card(task: dict[str, Any], now: datetime | None = None) -> str:
    """One task from /today, opened: title and when it's due."""
    today = today_local(now or datetime.now(UTC))
    due = iso_day(task.get("dueDate"))
    time = task.get("time") or task.get("dueTime")
    if task.get("overdue") and due:
        when = f"Overdue · was due {human_day(due, today)}"
    elif due:
        when = f"Due {human_day(due, today)}" + (f" at {time}" if time else "")
    else:
        when = "No due date"
    return f"☐ <b>{esc(truncate(task['title'], 200))}</b>\n<i>{esc(when)}</i>"


def task_done_card(task: dict[str, Any]) -> str:
    next_due = iso_day(task.get("nextDue"))
    note = f"Done · next one {day_label(next_due)}" if next_due else "Done"
    return f"✅ <s>{esc(truncate(task['title'], 200))}</s>\n<i>{esc(note)}</i>"


def task_moved_card(task: dict[str, Any], now: datetime | None = None) -> str:
    today = today_local(now or datetime.now(UTC))
    due = iso_day(task.get("dueDate")) or today + timedelta(days=1)
    return f"⏭ <b>{esc(truncate(task['title'], 200))}</b>\n<i>Moved to {esc(human_day(due, today))} · {day_label(due)}</i>"


# --- feedback -------------------------------------------------------------------

FEEDBACK_FOOTERS = {
    "read": "✓ Marked read",
    "in_progress": "… In progress",
    "done": "✓ Marked done",
    "spam": "🚫 Marked as spam",
}
_FOOTER_RE = re.compile(r"\n\n<i>(?:" + "|".join(re.escape(f) for f in FEEDBACK_FOOTERS.values()) + r")</i>$")


def feedback_text(item: dict[str, Any], now: datetime | None = None) -> str:
    """💬 New feedback · Question, the message quoted, then who and when."""
    message = str(item["message"])
    quote = "<blockquote expandable>" if len(message) > 400 or message.count("\n") > 6 else "<blockquote>"
    sender = " · ".join(esc(part) for part in (item.get("name") or "Anonymous", item.get("contact")) if part)
    when = ""
    if item.get("createdAt"):
        when = f" · <i>{esc(stamp(parse_instant(item['createdAt']), now or datetime.now(UTC)))}</i>"
    return (
        f"💬 <b>New feedback</b> · {esc(item['kindLabel'])}\n"
        f"{quote}{esc(message)}</blockquote>\n"
        f"— {sender}{when}"
    )


def with_feedback_footer(html_text: str, status: str) -> str:
    """The card with its status footer replaced (none for "new")."""
    base = _FOOTER_RE.sub("", html_text)
    footer = FEEDBACK_FOOTERS.get(status)
    return f"{base}\n\n<i>{esc(footer)}</i>" if footer else base


# --- contact (job offers and projects from the public /contact form) ---------------

CONTACT_FOOTERS = {
    "replied": "✓ Marked replied",
    "archived": "🗄 Archived",
}
_CONTACT_FOOTER_RE = re.compile(r"\n\n<i>(?:" + "|".join(re.escape(f) for f in CONTACT_FOOTERS.values()) + r")</i>$")


def contact_text(item: dict[str, Any], now: datetime | None = None) -> str:
    """✉️ New contact · Job offer, who (and company) with their email, the message quoted, when."""
    message = str(item["message"])
    quote = "<blockquote expandable>" if len(message) > 400 or message.count("\n") > 6 else "<blockquote>"
    sender = " · ".join(esc(part) for part in (item.get("name"), item.get("company")) if part)
    when = ""
    if item.get("createdAt"):
        when = f" · <i>{esc(stamp(parse_instant(item['createdAt']), now or datetime.now(UTC)))}</i>"
    return (
        f"✉️ <b>New contact</b> · {esc(item['topicLabel'])}\n"
        f"<b>{sender}</b>\n"
        f"{esc(item.get('email') or '')}\n"
        f"{quote}{esc(message)}</blockquote>\n"
        f"<i>Reply by email</i>{when}"
    )


def with_contact_footer(html_text: str, status: str) -> str:
    """The card with its status footer replaced (none for "new")."""
    base = _CONTACT_FOOTER_RE.sub("", html_text)
    footer = CONTACT_FOOTERS.get(status)
    return f"{base}\n\n<i>{esc(footer)}</i>" if footer else base


# --- the AI assistant (/ask) ------------------------------------------------------

ASK_PROMPT_TITLE = "🤖 Ask the assistant"
ASK_PROMPT = f"<b>{ASK_PROMPT_TITLE}</b>\nWhat would you like to know or do?"
ASK_PLACEHOLDER = "Ask anything…"
ASK_BUSY = "⏳ Still working on your last question. One at a time, please."
ASK_EMPTY = "🤷 <b>No answer this time</b>\nTry asking again, perhaps differently."
ASK_NEW = "🆕 <b>New conversation</b>\nThe last one is still in the app under Assistant. /ask to start."
ASK_NEW_NONE = "🆕 <b>Ready for a new conversation</b>\n/ask to start."
ASK_STALE = "This question was already answered or replaced by a newer message."
ASK_WORKING = "⏳ Working on it…"
PHOTO_TOO_LARGE = "🖼 <b>That picture is too large</b>\nUp to 3 MB; send it as a photo rather than a file and Telegram makes it smaller."
PHOTO_WRONG_TYPE = "🖼 <b>I can't read that kind of picture</b>\nSend a JPEG, PNG, WebP or GIF, or send it as a photo."
PHOTO_NOT_DOWNLOADED = "🖼 <b>I couldn't get that picture from Telegram</b>\nSend it again in a moment."


def is_ask_prompt(text: str | None) -> bool:
    return (text or "").split("\n", 1)[0].strip() == ASK_PROMPT_TITLE


def ask_refusal(code: str, message: str | None) -> str | None:
    """The assistant's own refusals (the turn never ran), or None for any other error."""
    if code == "ai_disabled":
        return "🤖 <b>The assistant is off</b>\nAdd ANTHROPIC_API_KEY on the server to switch it on."
    if code == "monthly_limit":
        return f"💸 <b>This month's assistant budget is used up</b>\n{esc(message or '')}".rstrip()
    if code == "rate_limited":
        return f"⏳ <b>Slow down a little</b>\n{esc(message or '')}".rstrip()
    return None


# The confirm card stays this short, so the outcome added under it on a tap still
# fits Telegram's 4096 characters.
CARD_ROOM = 3500


# Under a confirm card that doesn't show every change (no ✅ Confirm then: a tap decides them all).
CONFIRM_IN_APP = "Open the chat to confirm"


def card_view(cards: list[dict[str, Any]]) -> tuple[str, bool]:
    """The confirm cards of one step as one message: what will change, field by field,
    and whether it shows all of it (False: the keyboard offers no ✅ Confirm).

    Too many to show: the first ones and "+3 more in the app. Open the chat to confirm".
    One card too long on its own: its start, "…" and the same hint.
    """
    parts = []
    for card in cards:
        icon = "🗑" if card.get("destructive") else "✏️"
        lines = [f"{icon} <b>{esc(card.get('title') or 'Change')}</b>"]
        for detail in card.get("details") or []:
            lines.append(f"{esc(detail.get('label', ''))}: {esc(truncate(str(detail.get('value', '')), 300))}")
        parts.append("\n".join(lines))
    head = "Confirm this change?" if len(cards) == 1 else f"Confirm these {len(cards)} changes?"
    whole = f"<i>{head}</i>\n\n" + "\n\n".join(parts)
    if not parts or shown_length(whole) <= CARD_ROOM:
        return (whole if parts else f"<i>{head}</i>"), True
    for shown in range(len(parts) - 1 or 1, 0, -1):
        body = f"<i>{head}</i>\n\n" + "\n\n".join(parts[:shown])
        hidden = len(parts) - shown
        more = f"\n\n<i>+{hidden} more in the app. {CONFIRM_IN_APP}</i>" if hidden else f"\n\n<i>{CONFIRM_IN_APP}</i>"
        if shown == 1 or shown_length(body + more) <= CARD_ROOM:
            return fit(body, CARD_ROOM, tail=more), False  # one card can be long on its own
    raise AssertionError("unreachable: the loop ends at one card")


def result_lines(results: list[dict[str, Any]]) -> str:
    """What became of the cards just answered: ✅ Created task · Buy milk / ✖️ Cancelled / ⚠️ the error."""
    lines = []
    for result in results:
        status = result.get("status")
        summary = esc(truncate(str(result.get("summary") or ""), 200))
        if status == "approved":
            label = esc(result.get("label") or "Done")
            lines.append(f"✅ <b>{label}</b>" + (f" · {summary}" if summary else ""))
        elif status == "declined":
            lines.append("✖️ <b>Cancelled</b>")
        elif status == "error":
            lines.append("⚠️ <b>Didn't work</b>" + (f" · {summary}" if summary else ""))
    return "\n".join(lines)


def notice_lines(notices: list[dict[str, Any]]) -> str:
    return "\n".join(("⚠️ " if n.get("tone") == "error" else "") + f"<i>{esc(n.get('text', ''))}</i>" for n in notices)
