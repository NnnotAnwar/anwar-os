# osbot

anwar.os's own Telegram bot (aiogram 3, long polling). It serves exactly one
chat, the owner's (`OSBOT_OWNER_CHAT_ID`); everyone else gets "Sorry, this is a
private bot."

**Today Mini App.** `/start`, `/help` and the `/today` card have a **📱 Open Today**
button that opens the Today Mini App (`<OSBOT_APP_URL>/tg?startapp=today`: tasks,
calendar, habits, goals). Sign-in from Telegram must be switched on in anwar.os Settings →
Telegram. Only over https (no button in dev). The menu button stays the command list; a
Mini App menu button left by an earlier release is put back at startup.

**Inbox and Quick note Mini Apps.** **📱 Open Inbox** (`/tg?startapp=inbox`) sits under
`/help` and under every "📥 Saved to Inbox" card: sort the inbox one card at a time
(Task / Note / Link / Idea / Event, Delete, Skip; swipe right for the likely destination,
left to delete). Quick note (`/tg?startapp=note`) writes a private note. Both are also one
tap away from the Today Mini App's header.

**Trip, Maintenance and People Mini Apps.** **📱 Open Trip** (`/tg?startapp=trip`) sits on
the "you leave tomorrow" card and, during a trip, on the morning brief: the day's plan,
tickets and the packing list. **📱 Open Maintenance** (`startapp=maintenance`) is on every
maintenance reminder (also after ✓ Done, ↩ Undo and a snooze): Overdue and Due soon, done or
snoozed in a tap. **📱 Open People** (`startapp=people`) is on birthday cards, the
catch-up nudge and the `/people` overview: birthdays with gift ideas, catch-ups, search.
All three are in the Today Mini App's More (⋯) sheet too. Only over https, like the rest.

| | |
|---|---|
| `/start` | short welcome and the main menu keyboard: 📅 Today · ➕ Task · ❓ Help |
| `/help` | every command, with Today and Open anwar.os buttons |
| `/today` | calendar, due tasks (5 per page, numbered) and new feedback; a number opens the task: ✓ Done, ⏭ Tomorrow, ↗ Open, each with ↩ Undo |
| `/note`, `/link`, `/idea`, `/task` `<text>` | save straight into that module; without text, asks for it (ForceReply) |
| `/event <text>` | a calendar event, read like the calendar's quick add in the owner's time zone: today, tomorrow, weekday names, `22.12.` (or `22.12` next to a time), `14:00`, `14-15:30`, `7pm-8pm`; no time = all day, no end = one hour; lines after the first go into its notes. The card: `📅 Dentist · Tue 22 Dec · 14:00–15:00` with ↗ Open and ↩ Undo; without text, asks for it (ForceReply) |
| `/save <text>` | save to the default destination (Inbox) |
| `/lent <who> <what>`, `/borrowed <who> <what>` | Lent & borrowed, read by the web app (`src/modules/loans/lib/parse.ts`): the first words are matched against People (full name, a unique first name, or another ending of it, like "Пете" for Петя; no transliteration between alphabets), the rest is what; an amount with a currency (`500 czk`, `€20`, `300 руб`) is money; a leading "дал", "lent", "půjčil"… is skipped. Reminds after 14 days. `🤝 Lent out` / `↩ Borrowed` card with ↗ Open and ↩ Undo; without text, asks for it (ForceReply) |
| `/parcel <number> [label]` | track a parcel (Parcels): the number is found in the text (spaces are fine) and the carrier detected; `📦 Parcel saved` with the title, carrier and first status (Česká pošta, and Packeta / DHL with their keys, are checked at once). Adding a number that's already there says so. Without text, asks for it |
| `/parcels` | parcels on the way and waiting for pickup, ready ones first: `1. Headphones · Ready for pickup at Z-BOX Anděl · until 28 Dec`, with ✓ *n* picked up for those waiting and ↗ Open Parcels |
| `/watch <link> [price]` | watch a product's price (Price watch): the page is read right away and the card says what was found: `🏷 Watching the price · Sony WH-1000XM6 · 7 990 Kč · Alza`, or `Price unavailable — check manually` when the shop blocks automated requests or has no machine-readable price; an amount after the link (`7500`, `7 499 Kč`) alerts only at or below it, otherwise on any drop. ↗ Open (the watch in the app) and ↩ Undo; without a link, asks for one (ForceReply). The same as "🏷 Watch price" on a message with a link |
| `/ask <question>` | the AI assistant (the app's **Assistant**, Claude): reads your tasks, calendar, budget, notes… and answers; without a question, asks for it (ForceReply). "typing…" while it works. A change it wants to make comes as a card (✏️ Create task · Title: …) with ✅ Confirm / ✖️ Cancel and ↗ Open chat; one tap answers every change of that step, so when the card can't show them all (too many or too long: "+3 more in the app. Open the chat to confirm") it has no ✅ Confirm, only ✖️ Cancel and the chat. Then the card shows the outcome (✅ Created task · Buy milk) and the reply follows. One ongoing conversation, also listed in the app; one question at a time. Replies are Claude's light Markdown rendered as Telegram HTML (`markdown.py`). A photo (or a JPEG / PNG / WebP / GIF sent as a file, up to 3 MB) captioned `/ask …` or sent as the answer to the `/ask` prompt goes with the question (the caption, which may be empty): the bot sends the largest size up to 1600 px, held in memory only; the web app shows it to Claude for that turn and stores a note in its place, never the photo (the web chat shows 📷). One photo per message: of an album only the captioned one counts |
| `/new` | the next `/ask` starts a new conversation (the old one stays in the app) |
| `/find <text>` | the app's global search (the same as ⌘K, every module the owner has): the best 8 across notes, tasks, links, files, ideas and the rest, each a numbered line with the module's icon, title and one fact (a date, an amount), and ↗ 1 … ↗ 8 buttons that open them in the app; "Nothing found" when there is nothing; without text, asks for it (ForceReply) |
| inline mode: `@<bot> <text>` in any chat | the owner's items above the input field (up to 20, best match first: the kind's emoji, title and one line); a tap sends a ready message into that chat. Links, published notes (`/writing/…`), public projects (`/projects/…`), the public CV (`/cv`, once published) and `/now` go as **title + public URL** (Telegram makes the preview); private notes go as their **plain text** (cut to one message with "…", never a link into `/app`), listed as "🔒 Private note"; ideas and tasks as their text. Documents, maintenance, trips, price watches, warranties, parcels, transport stops, files and download links, budget, journal, inbox, feedback, contacts, People and Lent & borrowed are **never** offered. Without text: recent links, published writing, `/cv` and `/now`. **Owner only**: anyone else gets an empty list; every answer is `is_personal` with `cache_time` 0, so Telegram never caches or shares results. Needs `/setinline` in @BotFather once (startup logs a hint while it is off) |
| any message, forward or URL | "Save this to…" 📥 Inbox · ✅ Task · 📝 Note · 🔗 Link · 💡 Idea · 📅 Event · 📖 Book · 🎬 Film · 🏷 Watch price (with a link) · 🤝 Lent · ↩ Borrowed · ✕ Cancel. Lent and Borrowed read the text like `/lent` and `/borrowed` (so "дал Пете дрель" said in a voice message can go there after ↩ Undo of its Inbox save). Book and Film take the first line as the title and keep a link in the message (Goodreads, IMDb, ČSFD…) as its link; they land on the want list, and the author, year and cover can be looked up in the app |
| after saving | ↗ Open and ↩ Undo (for 2 hours; Undo offers the other destinations) |
| voice message | transcribed on the web app (ElevenLabs Speech-to-Text, language detected), then handled like text: `🎙 Heard` + the transcript (with 🤖 Ask the assistant instead), and under it the text saved to the default destination (Inbox) with ↗ Open · ↩ Undo. Captioned `/ask`, sent as the answer to the `/ask` prompt, or starting with "/ask": the transcript goes to the assistant. Up to 5 minutes (longer ones are refused before downloading); without `ELEVENLABS_API_KEY` on web: "Voice messages are off" |
| reminders | `⏰ Dentist in 30 min · 14:00` with 💤 10 min / 1 h, ✓ Got it, ↗ Open in calendar |
| task reminders | at a task's due time (the owner's zone), once: `⏰ Order the menus · Due now · 20:00` with ✓ Done, ⏭ Tomorrow (keeps the time, so it reminds again tomorrow), 💤 10 min / 1 h, ↗ Open task; Done and Tomorrow have ↩ Undo. Comes up to 6 hours late after an outage ("Was due …"); a time set after it had passed reminds of nothing. Snoozes live in memory, like the calendar's (`task_reminders.py`) |
| feedback alerts | the message quoted, ↗ Open, ✓ Mark read, 🚫 Spam, ↩ Undo |
| `/week` | the week in review (below), with ↗ Open in app and 🔄 Refresh |
| `/month` `[last \| YYYY-MM]` | the monthly report (this month so far by default), with ↗ Open in app, 📄 PDF and 🔄 Refresh |
| payment reminders | from 10:00 the day before a recurring expense charges: `💳 Tomorrow: Netflix · 299 CZK` (several: one list with the total), ↗ Subscriptions |
| budget limits | once a category reaches 90 % of its monthly limit (Budget → Limits): `⚠️ Food: 92 % of the monthly limit` with what's left and, when it heads past the limit, the month-end pace; once it's used up: `🔴 Food: monthly limit used up` and by how much; each once per category and month (a jump straight past 100 % sends only the second), ↗ Limits |
| `/habits` | today's habits as buttons (`✅ 🧘 Stretch · 🔥 4` / `⬜ Read`): a tap ticks one off or back and the card redraws with the new streaks; ↗ Open in app, 🔄 Refresh. Buttons carry their day, so an old card changes its own day |
| `/goals` | this year's active goals (the owner's year), each with a bar and where it stands against the year (`▰▰▰▰▰▰▱▱▱▱ 12 of 20 books · 60 % · 🟠 behind`); a goal that counts a number gets `1 · +1` and `1 · Set…` (a ForceReply prompt for the new number, `12` or `12,5`); both log through the goals module's own actions and the card redraws in place; ↗ Open, 🔄 Refresh. The Set… prompt links to its goal, so its answer still works after a restart (then a fresh card is sent instead of redrawing the old one) |
| `/reading` (or `/media`) | the books, films and series in progress, with this year's count (`📚 Reading & watching · 2026: 14 books, 31 films`): a book has a bar and its page (`▰▰▱▱▱▱▱▱▱▱ p. 120 of 600 · 20 %`) and `1 · Page…` (a ForceReply prompt for the page, `150` or `150/600`, that links to the item so the answer works after a restart); a series has its episode (`S2 · E5`) and `2 · +1 ep`; each item has `✓ Done`, which asks for ★ to ★★★★★ (or Skip, ← Back) and marks it done today. All through the media module's own actions; the card redraws in place; ↗ Open, 🔄 Refresh. Shows 8, the rest are in the app |
| habit reminders | at a habit's own reminder time, if it isn't done yet: `⏰ Time for 🧘 Stretch` with a tick button; the evening nudge (off unless switched on in Habits) lists what's still open. Once a day each; nothing when all is done (`habits.py`) |
| `/brief` | the morning brief on demand (below), with ↗ Today and 🔄 Refresh |
| morning brief | at the time set in Settings → Telegram (default 08:00 the owner's time, on by default), once a day: today's calendar (time · title · place), tasks due today numbered like /today (a number opens the same task card) and the overdue count, today's habits as tick buttons (a tick redraws the brief), spending this month against the Budget limits (what's left, categories at ≥ 90 %) or the plan, payments charging today, a 🔧 maintenance line when a chore is due today or overdue (`🔧 Maintenance · 1 overdue · 1 due today: 🚗 STK 20 Nov, …`); "🌤 Nothing planned — a clear day" when empty; one 🎯 goals line (how many of this year's goals keep up with the year, the furthest behind by name); during a trip `🧳 Lisbon · Day 3 of 8` under the weather with today's plan (up to 5 lines, check-outs included); `🎂 Birthday today: Anna (30)` when People has one (with how many gift ideas wait in the app); `🚏 <b>Home → work</b>: 🚋 22 in 4 min (+1) · 🚋 22 in 12 min · …` right after the weather when Transport has a stop (the first one whose Today hours include now, else the first). Skipped when the bot is more than 3 hours late, so it never arrives at lunch (`brief.py`) |
| `/journal` | "🌙 How was today?" with 😞 🙁 😐 🙂 😄; a face saves the mood and a ForceReply prompt asks for one line (⏭ Skip); the saved line comes back with ↩ Undo and ↗ Open. Undo is kept in memory: after a restart the button says so |
| `/closing` | the closing checklist: the `- [ ]` items of the note titled **Закрытие смены** as buttons (⬜ / ✅); a tap ticks the item in the note itself, so the app shows the same list; ↗ Open note, 🔄 Refresh, and once something is ticked ↺ Start over (a second tap confirms; clears every tick in the note). With no such note it says how to make one |
| closing list | the same card at 22:20 on a work day (an event in the **Work** category in the calendar that day), once; sending it clears the note's ticks, so every shift starts from an empty list (`closing.py`) |
| evening question | the same card at the time set in Journal (default 21:30, on by default), once a day, only while the day has no mood; skipped more than 3 hours late. A window past midnight still asks about the day it started on (`journal.py`) |
| document expiry | at 10:00 on each reminder day of a document (Documents; default 90, 30, 7 days before and on the day): `🪪 Residence permit expires in 30 days · 24 Dec 2026`, one card per document, with ↗ Open, ✓ Renewed (opens the app with the new expiry date ready) and 💤 Remind tomorrow (kept by the web app); once more the day after it expires. A day missed while the bot was down is sent late, once; a stage a later one replaced is dropped (`documents.py`) |
| `/people [name]` | someone from People: `👤 Anna Nováková · friends`, the birthday (`🎂 24 Dec 1996 · in 3 days · turns 30`), when you last talked and the cadence (overdue in bold), how to reach them (web links such as Telegram, WhatsApp and Instagram are tappable; phone and email as copyable code), open gift ideas, the latest timeline notes and the notes, with 💬 Talked today and ↗ Open. Several matches: a numbered list with number buttons. Without a name: birthdays in the next 30 days and who is overdue, numbered (`people.py`) |
| `/bus [stop]` (or `/tram`) | the next departures from the stops saved in Transport, 3 per stop: `🚏 <b>Home → work</b>` then `🚋 22 Bílá Hora · 4 min (+1)` (🚇 metro, 🚌 bus, 🚎 trolleybus, 🚆 train, ⛴ ferry; the delay in minutes when known), with a 🚏 button per stop (6 departures, ⬅ All stops), 🔄 Refresh (edits the message, toast "Updated 08:14") and ↗ Open. `/bus Anděl` searches any PID stop by name (diacritics optional): one match shows its board, several give a button each (with the zone or platforms). Without saved stops: ↗ Add a stop. Without `GOLEMIO_API_KEY` on web: "Departures are off"; Golemio down: "Golemio isn't answering" |
| `/warranty [name]` | a purchase from Warranties: `🛡 Dyson V12 · Ends in 23 days`, how long it's covered, where and when it was bought (price), the warranty length, the serial number, with 🧾 Receipt (the receipt's page in Files, behind the owner's sign-in) and ↗ Open. Several matches: a numbered list with number buttons. Without a name: what's under warranty, ending soonest first (8 at most) (`warranties.py`) |
| birthdays | at 10:00 three days before a birthday and on the day (People): `🎂 Anna's birthday is in 3 days · Thu 24 Dec · turns 30` with the open gift ideas (a linked idea opens its shop page, with its price) and ↗ Open; on the day `🎂 Anna's birthday is today!` with 💬 Wished Anna (logs Talked today). A 3-day card missed while the bot was down comes late, once, while the birthday is still ahead; a birthday itself missed is skipped, never sent a day late |
| catch-up nudge | Saturdays from 11:00 (until 3 hours later), once a week, only when someone is past the cadence set on them: `👋 Time to catch up · 3 people`, each with when you last talked and the cadence (8 at most, most overdue first), a 💬 button per person that logs Talked today (the button goes, the card says so) and ↗ People |
| maintenance | at 10:00 when a chore enters its remind window (Maintenance; N days before, set per item, default by category) and on the due day: `🚗 STK due in 30 days · 24 Dec 2026`, one card per item, with ✓ Done (logs it today and moves the next due date on per its schedule, then ↩ Undo), ⏰ 1 week, ⏰ 1 month (kept by the web app: one more card that day) and ↗ Open. A day missed while the bot was down is sent late, once, within a week; a stage a later one replaced is dropped (`maintenance.py`) |
| lent & borrowed | at 10:00 owner time on the agreed return day, or N days after it changed hands (14 by default): `🤝 Drill · lent to Petr Novák 14 days ago` (`↩` for borrowed) with the agreed day ("Was due back 15 Dec (7 days ago)"), the money between you and the note; ✓ Returned (with ↩ Undo), ⏰ 1 week (kept by the web app: one more card that day) and ↗ Open. A day missed while the bot was down is sent late, once, within a week; a reminder day that had passed before the entry was made is never sent (`loans.py`) |
| parcel status | once a minute the bot asks web to check the parcels due a check (`POST parcels/refresh`; web keeps the pace: 30 min while moving, slower when quiet, never after delivery or 30 days), then sends one card per changed status: `📦 Headphones · Ready for pickup at Z-BOX Anděl · until 28 Dec`, the carrier's words when they add something, `Zásilkovna · Z 123 4567 890`, with ↗ Track (the carrier's page; ↗ Open without one) and ✓ Picked up (done and archived). Each status once (`osbot_deliveries` kind `parcel`); the first status and the ones the owner set himself are never sent (`parcels.py`) |
| 📦 Parcel among "Save this to…" | only when the message has something like a tracking number (the target's `pattern`, `TRACKING_HINT` in `src/modules/parcels/lib/extract.ts`): a number, or a forwarded shipping email or SMS; the parcels module finds the number and the carrier (also from a carrier named in the text) |
| price watch | every 10 minutes the bot asks the app to check the product pages that are due (`POST prices/check`; the app checks at most 4, one per shop, each page every 6–12 hours, politely: its own User-Agent, robots.txt, never around a block). Every minute, the alert cards: `🏷 Sony WH-1000XM6 · 7 990 Kč (−1 000, lowest so far) · Alza` on a drop; per watch instead only at or below a target (`At or below your 8 000 Kč`) or when it's back in stock. One card per new price, with ↗ Open (the product page) and ⏸ Stop watching (then ▶ Resume) (`prices.py`) |
| rain & air alerts | every 10 minutes the bot asks the app what's due (`GET weather/alerts/due`); the app decides from Open-Meteo's 15-minute forecast for the Weather place: rain, snow or a storm starting within ~45 minutes after two dry hours (at least 0.2 mm in 15 minutes, not drizzle), once per episode (rain separated by 2 dry hours): `🌧 Light rain in ~30 min · 16:45–18:00, up to 2 mm · 12°` (❄️ snow in cm, ⛈ `Thunderstorm in ~20 min · …, heavy rain, up to 9 mm`; light / moderate / heavy by the peak rate); and once a day `😷 Air is getting bad · AQI 85 (very poor) from 18:00` when the European AQI reaches 60 within two hours. Only inside the alert windows set on the Weather page (weekdays 07:00–09:30 and 16:00–20:00 by default, none at weekends) or the hour before a calendar event with a location (then `Before Dentist at 17:30 · Vinohradská 12` under it), never 22:00–07:00. ↗ Forecast and 🔕 Mute today (kept by the web app until the owner's tomorrow; the Weather page can unmute) (`weather_alerts.py`) |
| trip departure | at 18:00 the evening before a trip's first day (Trips): `🧳 Lisbon tomorrow · 1–8 May 2027`, the packing progress (`🎒 Packed 12 of 20`), the first thing on the plan (day, time, title, booking reference, address) and any document warning (⚠️ expires within the months after the return, ⛔ before or during the trip; names and dates only), with ↗ Open. Missed while the bot was down: sent until noon on the day, once. A trip moved to other dates gets a new card; a trip marked done gets none (`trips.py`) |
| warranty ending | at 10:00 owner time 30 days and 7 days before a purchase's warranty ends (Warranties): `🛡 Warranty on Dyson V12 ends in 30 days · 14 Jan 2027`, the shop and the purchase, with 🧾 Receipt (when one is linked) and ↗ Open. A day missed while the bot was down is sent late, once, within a week; the 30-day card is dropped once the 7-day one is due. A purchase with a claim open, or replaced or refunded, gets none; one added late never gets the stages it missed (`warranties.py`) |
| weekly review | Sundays from 19:00, once: tasks done / added / overdue, 🎯 focus (top 3 due or overdue), next week's calendar, spending vs last week with top categories and the Budget plan, payments next week, new ideas / notes / links / feedback, 🔧 maintenance due by next Sunday (and anything overdue), 🤝 what's lent out and borrowed (`🤝 3 things lent out (1 overdue) · 1 borrowed`), the 🎯 goals line as in the brief; ↗ Open in app, 💤 1 h, ⏭ Skip |
| monthly report | the 1st from 10:00, once, for last month: spending vs the month before with top categories and the biggest changes, income and net, subscriptions a month, tasks done / added, new notes / ideas / links / feedback, site views with top pages. Its PDF is filed into Files → Reports first; ↗ Open in app, 📄 PDF |

Messages are HTML (`texts.py`), edited in place where a button changes them,
and every button press gets an answer (a toast) even when it has expired.
Failures say what kind they are (app down, signature/config problem, bad input,
item gone) with a 🔄 Try again where retrying can help; the details go to the
log. Snoozes are kept in memory (`snooze.py`), so a restart forgets them; the
button then says so. The command menu and the bot's descriptions are set at
startup when they differ from `app.py`/`texts.py`.

## How it talks to the app

The bot has **no database access**. It calls the web app's internal API,
`/api/internal/osbot/*` (code in `src/modules/osbot/`), over the stack's internal
network (`OSBOT_API_URL=http://web:3000`). Every request is signed with
`OSBOT_API_SECRET`:

```
signature = hex(HMAC-SHA256(secret, f"{ts}\n{nonce}\n{METHOD}\n{path?query}\n{body}"))
headers   = x-osbot-timestamp, x-osbot-nonce, x-osbot-signature
```

The web app refuses anything outside a 60 s window, any reused signature and
any mismatch, then acts as the site owner with row-level security on.

| Endpoint | |
|---|---|
| `GET capture/targets` | destinations for the buttons, default first |
| `POST capture` | `{ kind?, text, url? }` (no kind = default) → `{ kind, id, title, url, duplicate }`; `kind: "event"` parses the first line with the calendar's quick add (`src/modules/calendar/lib/quick-add.ts`) and adds `when` ("Tue 22 Dec · 14:00–15:00"); `kind: "price"` watches the link's price (an amount after it is the target) and adds `detail` ("7 990 Kč · Alza" or "Price unavailable — check manually · IKEA") |
| `POST capture/undo` | `{ kind, id }`: deletes what a capture just created |
| `GET today` | agenda summary (tasks with their `id`) |
| `POST tasks/action` | `{ id, action: complete \| reopen \| postpone \| schedule, dueDate? }` |
| `GET reminders/due?until=<epoch ms>` | due reminders (recurrences expanded, each with a calendar `url`) |
| `POST reminders/ack` | `{ keys }` once sent: idempotent |
| `GET tasks/reminders/due`, `POST tasks/reminders/ack` | task reminders (`src/modules/osbot/task-reminders.ts`): `{ items: [{ key, id, title, dueDate, time, at, late, when, url }] }`; `{ keys }` once sent (`osbot_deliveries` "task", key `<task id>:<date>T<HH:MM>`, so a new time arms it again) |
| `GET feedback/new`, `POST feedback/ack` | feedback alerts, same pattern |
| `POST feedback/status` | `{ id, status }`, returns the previous status (for Undo) |
| `POST heartbeat` | every minute; Settings → Telegram shows it |
| `GET payments/due` | recurring expenses charging tomorrow (owner's timezone) not reminded yet, each with a `key` |
| `POST payments/ack` | `{ keys }` (`<recurring id>:<date>`) once sent: idempotent |
| `GET budget-limits/due` | categories at 90 % / 100 % of their monthly limit this month not announced yet, each with `key` and every `keys` it settles |
| `POST budget-limits/ack` | `{ keys }` (`<category id>:<YYYY-MM>:<90\|100>`) once sent: idempotent |
| `GET weekly?date=` | the review of the week (Mon–Sun) containing `date`, default today, with `delivered` |
| `POST weekly/ack` | `{ week }` (its Monday) once the Sunday review is sent: idempotent |
| `GET monthly?month=` | the monthly report (`YYYY-MM`, default this month so far), with `delivered` |
| `POST monthly/pdf` | `{ month }`: saves its PDF into Files → Reports (replacing that month's copy); `{ saved, fileId, name, url }`, `saved: false` without object storage |
| `POST monthly/ack` | `{ month }` once the report on the 1st is sent: idempotent |
| `GET habits?date=` | the day's habits (default today) for the `/habits` card: `{ date, label, habits: [{ id, name, emoji, done, current }], done, total, url }` |
| `POST habits/toggle` | `{ id, date? }`: flips one habit for that day, returns `toggled` plus the day's card |
| `GET habits/nudges`, `POST habits/nudges/ack` | habit reminders and the evening nudge due now; `{ date, reminders: [ids], evening }` once sent |
| `GET search?q=` | `/find` (`src/modules/osbot/search.ts`): the global search (`src/core/search.ts`) as the owner, flattened and ranked: `{ query, items: [{ module, moduleName, title, meta, url }], more, failed }` (8 at most; `q` up to 100 characters) |
| `GET inline?q=` | inline mode (`src/modules/osbot/inline.ts`, what may be shared: `lib/inline.ts`): links, notes, public projects, `/cv` + `/now`, ideas and tasks as the owner, ranked: `{ query, items: [{ id, kind, title, description, url, text, cut, thumbnail }], failed }` (20 at most; `url` is always public, `text` plain; no `q` = the defaults) |
| `GET goals` | this year's active goals for the `/goals` card (`src/modules/osbot/goals.ts`): `{ year, yearPercent, goals: [{ id, title, label, percent, pace, measurable, current, target, unit, url }], total, url }` (10 at most; `total` counts all) |
| `POST goals/log` | `{ id, by }` (+1 sends `by: 1`): through the goals module's `logProgress`; returns `{ goal, …the card }`; 404 `gone` when the goal was deleted |
| `POST goals/set` | `{ id, value }` (Set…): through `setProgress`; the same answer |
| `GET media` | in progress, for the `/reading` card (`src/modules/osbot/media.ts`): `{ items: [{ id, kind, emoji, title, creator, label, percent, currentPage, totalPages, next, rating, url }], total, year, url }` (8 at most; `total` counts all) |
| `POST media/progress` | `{ id, page, totalPages? }` (Page…) or `{ id, nextEpisode: true }` (+1 ep): through the media module's `setProgress` (an item on the want list starts); returns `{ item, …the card }`; 404 `gone` when it was deleted |
| `POST media/done` | `{ id, rating? }` (1–5 or null): through `setStatus` (done today); the same answer |
| `GET brief` | today's morning brief, with `delivered`, `trip` (the trip under way: `{ name, dayLabel, items: [{ title, kind, time, ending, address }], url }` or null) (`transport`: `{ title, departures: [{ line, emoji, when, delay }] }` or null) (and `goals`: `{ active, onTrack, behind: [{ title, percent }], behindCount, url }` or null, and `maintenance`: `{ overdue, due, items: [{ title, emoji, dueOn, dateLabel, overdue }], url }` or null; the weekly review has the same, `due` counting through next Sunday) |
| `GET brief/due` | `{ due, date, time, brief }`: the brief only when it should go out now (switched on, within 3 h of its time in the owner's zone, not sent that day) |
| `POST brief/ack` | `{ date }` (brief/due's `date`) once sent: idempotent |
| `GET journal?date=` | the question card for a day (default today): `{ date, today, label, short, entry: { mood, text } \| null, url }` |
| `POST journal/save` | `{ date, mood?, text? }`: a face (`null` clears it) and/or the line; a field left out keeps its value; returns the card and `previous` (Undo writes it back) |
| `GET closing`, `GET closing/due`, `POST closing/ack`, `POST closing/toggle`, `POST closing/reset` | the closing checklist (`src/modules/osbot/closing.ts`): the card `{ date, label, shift, ready, hint, items: [{ line, text, done }], done, total, url }`; due from 22:20 on a work day; `{ date }` once sent (also clears the note's ticks); `{ line, date? }` ticks or unticks that line in the note (409 when the note changed); reset `{ date? }` clears every tick |
| `GET journal/due`, `POST journal/ack` | the evening question when due (`{ due, date, time, card }`; not once the day has a mood); `{ date }` once sent |
| `GET documents/reminders/due` | expiry reminder cards due now (10:00 owner time), not sent yet: `{ items: [{ id, name, emoji, kindLabel, dateLabel, daysLeft, stage, late, dueLabel, snoozed, keys, url, renewUrl }] }` |
| `POST documents/reminders/ack` | `{ keys }` (`<document id>:<expires on>:<90…0 \| expired \| snooze-<date>>`) once sent: idempotent |
| `POST documents/snooze` | `{ id }`: one more card tomorrow at 10:00; `{ snoozedUntil, label, time }` |
| `GET people/birthdays/due` | birthday cards due now (`src/modules/people/osbot.ts`, schedule in `lib/reminders.ts`): `{ items: [{ id, name, date, dateLabel, stage, daysLeft, age, late, gifts: [{ idea, url, price }], giftsMore, key, url }] }` |
| `POST people/birthdays/ack` | `{ keys }` (`<person id>:<birthday>:<3 \| 0>`) once sent: idempotent; people the owner can't see are skipped |
| `GET people/nudge/due`, `POST people/nudge/ack` | the Saturday catch-up card: `{ due, week, time, people: [{ id, name, last, cadence, overdueDays, url }], total, url }`; `{ week }` (its Monday) once sent |
| `POST people/talked` | `{ id, note? }`: Talked today from a button; `{ id, name, added, last }`; 404 `gone` when the person was deleted |
| `GET people?q=`, `GET people/card?id=` | `/people`: `{ kind: "person", person }` for one match, `{ kind: "matches", people: [{ id, name, meta, url }], more }` for several, `{ kind: "overview", birthdays, overdue, total }` without `q`; the card by id for a number button |
| `GET transport?stop=&q=&platform=` | `/bus` (`src/modules/transport/osbot.ts`): nothing → every saved stop; `stop` (a saved stop's id) → that one; `q` → a stop search; `platform` (a GTFS id from a search button) → its whole stop. `{ kind: "boards", view: "all" \| "stop" \| "lookup", boards: [{ id, title, subtitle, platform, unavailable, notices, fetchedAt, departures: [{ line, mode, emoji, headsign, platform, at, when, delay, text }] }], stops: [{ id, title }], time, url }`, `{ kind: "matches", query, matches: [{ platform, name, detail }], url }` or `{ kind: "none", url }`; 503 `transport_disabled` without the key, 502 `transport_unavailable` when the stop search fails, 404 `gone` for a removed stop |
| `GET maintenance/reminders/due` | maintenance reminder cards due now (10:00 owner time), not sent yet: `{ items: [{ id, title, emoji, categoryLabel, dateLabel, daysLeft, stage, late, sendLabel, scheduleLabel, notes, key, url }] }` |
| `POST maintenance/reminders/ack` | `{ keys }` (`<item id>:<due on>:<window \| due \| snooze-<date>>`) once sent: idempotent |
| `POST maintenance/done` | `{ id }`: done today, the next due date moves on; `{ logId, nextDueOn, nextLabel, url }` (a one-off: `nextDueOn` null, "All done") |
| `POST maintenance/snooze` | `{ id, period: "week" \| "month" }`: one more card on that day at 10:00; `{ until, label, time }` |
| `POST maintenance/undo` | `{ logId }`: ↩ Undo of the latest Done; `{ id, title, dueOn }` |
| `GET loans/reminders/due` | Lent & borrowed cards due now (10:00 owner time), not sent yet (`src/modules/loans/osbot.ts`, schedule in `lib/reminders.ts`): `{ items: [{ id, direction, title, name, sinceLabel, daysOut, expectedLabel, overdueDays, late, sendLabel, balance, note, key, url }] }` |
| `POST loans/reminders/ack` | `{ keys }` (`<loan id>:<remind on>`) once sent: idempotent |
| `POST loans/returned`, `POST loans/reopen` | `{ id }`: ✓ Returned today / its ↩ Undo; `{ id, title, name, url }` |
| `POST loans/snooze` | `{ id }`: one more card in a week at 10:00; `{ until, label, time }` |
| `POST prices/check` | the price watch's background run: checks the due product pages (at most 4, one per shop, ~30 s of work at most; the bot waits up to 60 s); `{ checked, due }` |
| `GET prices/alerts/due` | price alert cards not sent yet: `{ items: [{ id, key, reason: "drop" \| "target" \| "stock", title, shop, priceLabel, deltaLabel, lowest, targetLabel, url, appUrl }] }` |
| `POST prices/alerts/ack` | `{ keys }` (`<watch id>:<history point id>`) once sent: idempotent |
| `GET weather/alerts/due` | rain / air alerts due now (inside a window or before an event, not muted, not sent yet): `{ today, time, place, alerts: [{ key, kind: "rain" \| "air", emoji, title, detail, note }], url }` (`url` = the Weather page) |
| `POST weather/alerts/ack` | `{ keys }` (`rain:<YYYY-MM-DDTHH:MM>` = the episode's start, `air:<YYYY-MM-DD>`) once sent: idempotent |
| `POST weather/alerts/mute` | 🔕 Mute today: `{ mutedOn, label }` |
| `POST prices/stop`, `POST prices/resume` | `{ id }`: ⏸ Stop watching / ▶ Resume; `{ id, title, active, url, appUrl }`; 404 `gone` for a deleted watch |
| `GET trips/reminders/due` | departure cards due now (18:00 owner time on the eve), not sent yet: `{ items: [{ id, name, destinations, dateLabel, late, packing: { packed, total }, first: { emoji, title, dayLabel, time, address, bookingRef } \| null, documents: [{ name, tone, message }], key, url }] }` |
| `POST trips/reminders/ack` | `{ keys }` (`<trip id>:<starts on>`) once sent: idempotent |
| `POST parcels/refresh` | `{}`: checks the parcels whose next check has come with their carriers (up to five, one per carrier; the bot waits 60 s): `{ due, checked, changed }` |
| `GET parcels/updates/due` | status changes not announced yet (changed within 3 days): `{ items: [{ id, key, title, carrierLabel, numberLabel, status, statusLabel, line, detail, trackUrl, url, open }] }` |
| `POST parcels/updates/ack` | `{ keys }` (`<parcel id>:<status>`) once sent: idempotent |
| `POST parcels/picked-up` | `{ id }`: ✓ Picked up, archives it; the parcel as above (404 `gone` when it's not there) |
| `GET parcels` | `/parcels`: `{ items: [parcel as above, without key], url }`, ready for pickup first |
| `GET warranties/reminders/due` | warranty cards due now (10:00 owner time, 30 and 7 days before the end; `src/modules/warranties/osbot.ts`, schedule in `lib/reminders.ts`), not sent yet: `{ items: [{ id, name, shop, endsOn, dateLabel, daysLeft, stage, late, sendLabel, purchaseLabel, receiptUrl, key, url }] }` |
| `POST warranties/reminders/ack` | `{ keys }` (`<item id>:<ends on>:<30 \| 7>`) once sent: idempotent; purchases the owner can't see are skipped |
| `GET warranties?q=`, `GET warranties/card?id=` | `/warranty`: `{ kind: "item", item }` for one match (an exact name wins), `{ kind: "matches", items: [{ id, name, meta, url }], more }` for several, `{ kind: "none" }`, `{ kind: "overview", items, active, ending }` without `q`; the card by id for a number button (404 `gone` once deleted) |
| `POST assistant` | `{ text, image? }` (image: base64 JPEG / PNG / WebP / GIF, checked by its bytes, up to 4 000 000 characters; this route takes bodies up to ≈ 4 MB) or `{ decision: approve \| reject, card }`: one assistant turn in the owner's Telegram conversation (`src/modules/assistant/telegram.ts`, up to 150 s; the bot waits 180 s): `{ status, text, cards: [{ id, title, details, destructive }], results, notices, url }`. Refusals: 503 `ai_disabled`, 402 `monthly_limit`, 429 `rate_limited`, 409 `stale` (a card already answered or replaced), 400 `bad_image` (not one of those types, or over 5 MB) |
| `POST assistant/new` | ends that conversation: `{ ended: id \| null }` |
| `POST voice` | `{ audio: base64, mime, duration }` (body up to 6 MB): the recording as text, `{ text, language, seconds }` (`src/modules/osbot/voice-routes.ts`; the bot waits 120 s). The audio goes to ElevenLabs and is not stored; the seconds are logged for Settings and the monthly cap. Refusals: 503 `voice_disabled`, 413 `too_long` (over 5 min), 402 `monthly_limit`, 429 `rate_limited`, 502 `voice_failed` (ElevenLabs refused or failed) |
| `POST ops-alerts/check`, `POST ops-alerts/ack` | server alerts (`osbot/ops_alerts.py`): what started or stopped being wrong since the owner was last told; `{ items: [{ key, event }] }` once sent |

Loops run once a minute, just after the minute turns: heartbeat, reminders, task reminders (`task_reminders.py`),
feedback, payments, weekly (`digest.py`), monthly (`monthly.py`), budget limits (`budget_limits.py`), habits (`habits.py`), documents (`documents.py`), maintenance (`maintenance.py`), price alerts (`prices.py`), lent & borrowed (`loans.py`), trips (`trips.py`), parcels (`parcels.py`), warranties (`warranties.py`), birthdays and the catch-up nudge (`people.py`), the morning brief (`brief.py`) and the journal question (`journal.py`). For the brief and the journal question the web app decides when they are due, in the owner's time zone (`src/modules/osbot/lib/schedule.ts`: from their time until 3 hours later, measured in real time across DST changes). Each item is sent first and acknowledged after, so a crash can repeat
one message but never lose one. While the heartbeat is fresh, the web app stops
sending its own direct feedback alerts and leaves them to osbot.

Server alerts run every 5 minutes (docs/DEPLOY.md §19): disk, memory, backups,
certificates, containers, a pending reboot, ops-agent. The web app keeps their
state, so each problem is sent once (🔴, with ↗ Open Ops) and its recovery
once (✅); kinds and a mute are set in Ops → Server. When the app itself
doesn't answer two checks in a row, the bot says so on its own.

## Environment

| Variable | |
|---|---|
| `BOT_TOKEN` | from @BotFather (compose passes `OSBOT_TOKEN`) |
| `OSBOT_API_URL` | `http://web:3000` in the stack |
| `OSBOT_API_SECRET` | shared with web, `openssl rand -hex 32` |
| `OSBOT_OWNER_CHAT_ID` | your chat id (see docs/DEPLOY.md, "Connect osbot") |
| `BOT_VERSION` | set by the image build |
| `OSBOT_APP_URL` | optional, default `https://anwar-os.com` (Open anwar.os buttons and the 📱 Open Today / Inbox / Trip / Maintenance / People Mini App buttons) |
| `OSBOT_TIMEZONE` | optional, default `Europe/Prague` (times the bot formats itself) |

## Development

```sh
cd bots/osbot
uv sync
uv run pytest          # no network: Telegram and the web API are faked
```

Running it locally against `pnpm dev` needs a throwaway bot token of your own;
never reuse the production token (only one process may poll it).
