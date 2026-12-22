# Expense bot (`bots/expenses`)

Telegram front-end for **Budget** in anwar.os (@anwarexpensesbot). Every expense you send
is an ordinary Budget transaction: it shows up in `/app/budget` at once, and what you
change there shows up here. The bot keeps no expense data of its own.

## Using the bot

Send an amount, optionally with a note: `250 coffee`, `89`, `15,50`, `coffee 250`,
`250 kč tram`, `90 food yesterday`.

- `250 food` / `250 food lunch` names a Budget category directly and saves at once (Budget's
  quick-add parser: exact name, then a name or word that starts with what you typed).
- A note used before (`250 coffee`) is filed under the category Budget has it under most often.
- Otherwise an inline category picker appears: Budget's expense categories, most used in
  the last 90 days first, "Other" always reachable.
- The saved card shows amount, category, note, Prague time and the running day/month
  totals, with **Undo · Amount · Category · Note** buttons. Amount and note are edited by
  replying with text; the card is then replaced by an updated one.
- When the category (or its parent) has a monthly limit in Budget → Limits, the saved and
  updated cards add what's left of it: `🎯 Food · 800 CZK left of 6 000 CZK`, `⚠️` from
  90 %, `🔴 … over by …` once used up. osbot sends the 90 % and "used up" alerts.

**Other currencies.** `12 eur lunch`, `12€ coffee`, `€12`, `12 EUR`, `$5`, `5 usd`, `£20`,
`100 zł`, `5000 kzt` / `5000₸`, `300 rub` / `300 руб`, `10 chf` (Budget's currency list:
CZK, EUR, USD, GBP, PLN, KZT, RUB, CHF; a symbol before or after the amount, a code after
it; `kč`, `kc`, `czk`, `,-` are CZK). When Budget has an open account in that currency the
expense is saved there, in that currency. Otherwise it goes into the default account,
converted at the ČNB rate of its day (the rate Budget already fetches and caches), and the
amount as typed is kept at the end of the note, where Budget shows it too:
`lunch · 12.00 EUR` (Budget has no column for an original amount, so no migration). The
card shows both, `12.00 EUR ≈ 302 CZK`; history and CSV keep the original as well. An
amount edit stays in that currency (`15` makes it 15 EUR, re-converted at that day's
rate; `320 kč` turns it into a plain CZK amount), note edits keep the original. Without a
ČNB rate (ČNB unreachable and nothing cached) nothing is saved and the bot says so. The
day/month totals on the card are in CZK: other currencies count at their day's rate. The
`/today`, `/week` and `/month` cards count the same way, and like Budget's overview a refund
(money back in a spending category) lowers what that category spent; top categories are
Budget's top-level ones, subcategories rolled up. The day card lists a refund as a minus line.

**Income.** Start with a plus: `+25000 salary`, `+500 refund`, `+12 eur refund`, or use
`/income` (`/income 25000 salary`, or `/income` and then the amount). The category is
matched like for expenses but among Budget's **income** categories (name, then a note used
before), else an income-category picker appears. Same card, titled `💰 Income saved`,
with **Undo · Amount · Category · Note** and the month's income instead of the spending
totals. Tips work as before. Overviews, history, CSV and limits stay spending-only.

**Transfers.** `/transfer 2000 savings` moves money from the default account to the
account named "savings" (name, accents ignored, or else its kind: cash, bank, savings,
investment); `/transfer 2000 cash → savings` (also `->`, `>`, `to`, `from cash to
savings`) names both. `/transfer 2000` (or a name that matches nothing) shows the
accounts in the same currency to pick from; a bare `/transfer` asks for `2000 savings`
first. It is Budget's own transfer (two linked transactions), so it stays out of spending
and income as always. The card shows both balances and has **↩️ Undo**, which deletes both
legs. Picker and Undo buttons carry the accounts and amount, so they work after a restart.

**Tips after a shift.** At 23:30 on a work day (an event in the **Work** category in the
anwar.os calendar that day) the bot asks `💶 Tips · Fri 11 Dec 2026` with the shift and its
hours, once a day (the web app keeps that across restarts: `GET tips/due`, `POST tips/ack`).
Reply with the amount (`850`, `850 kč`), or `0` for none; a bare amount sent within 3 hours
of the question counts too, while `250 coffee` stays an ordinary expense. The answer is
**income** in Budget's **Tips** category on the shift's day (made on the first answer), in
the default account, with **↩ Undo** and the month so far (`tips.py`, `handlers/tips.py`).

**Receipt photos.** Send a photo of a receipt (or an image file, JPEG/PNG/WebP/GIF up to
3 MB): the bot shows "typing…" and sends it to anwar.os (`POST receipt`), which has Claude
read the total, currency, shop, date and one of your expense categories. The answer is
the same category picker a typed entry gets, with the shop as the note and Claude's
category first and ticked:

```
🧾 Read from the receipt
💸 312.50 CZK · Albert · Yesterday
Looks like 🍔 Food: tap ✓ to save, or pick another:
[✓ 🍔 Food] [🛒 Groceries] [🎉 Fun] … [✖ Cancel]
```

One tap saves it, exactly like `312.50 Albert` typed and picked: the receipt's date is the
expense's date ("no date on it, so today" otherwise), and a receipt in another currency
goes to an account in that currency or is converted at the ČNB rate with `· 12.00 EUR`
kept in the note. **A caption wins**: `250 food` under the photo is used as typed, with no
AI call; a caption that isn't an entry names the category when it is one (`fun`), else it
becomes the note (`team lunch`). Not a receipt, or no total found: the bot asks you to
type the amount. Without `ANTHROPIC_API_KEY` on web it says "Receipt reading is off", and
an AI failure gets a short message (details in both logs). The bot never holds an AI key
and never stores the photo: it is downloaded into memory, sent once and dropped (not on
disk, not in logs; the web app doesn't keep it either). The photo size sent is the one up
to 1600 px, like osbot's `/ask`.

**🛡 Add warranty.** The card of an expense saved from a receipt gets one more button:
**🛡 Add warranty** adds the purchase to Warranties in anwar.os (`POST warranty`) with the
name, shop, day and price from the receipt (its own currency), 24 months (the Czech
statutory period), linked to the expense, and the photo kept in Files → Warranties as its
receipt. This tap is the only time a photo is kept: the bot remembers the photo's Telegram
file id in memory (like the pickers) and downloads it again for that one call. The button
then becomes **🛡 Warranty ↗** (a link to the purchase); a second tap finds the same
purchase. After a restart the purchase is still added, without the photo (the toast says
to add the receipt in the app). Typed and voice expenses don't get the button.

**Voice messages.** Say it instead of typing: "двести пятьдесят кофе", "two hundred fifty
coffee", "dvě stě padesát káva", "сто евро обед", "плюс двадцать пять тысяч зарплата". An
audio file works too. The bot shows "typing…", sends the recording to anwar.os, which
transcribes it with ElevenLabs (the same code and key as osbot's voice messages,
`src/core/voice.ts`), and answers `🎙 Heard: <transcript>`. Then the transcript is an entry
exactly as if typed: the picker, income, other currencies (`expenses_bot/handlers/voice.py`).

- The bot's own parser reads it first (`expenses_bot/spoken.py`): ElevenLabs usually writes
  amounts as digits (`250 кофе.`); digit groups are joined (`25 000` → `25000`), a leading
  "плюс" / "plus" is `+`, a final full stop goes. Currency names as spoken (`евро`, `eura`,
  `korun`, `крон`, `dollars`, `долларов`, `рублей`, `тенге`, `злотых`, `franků` …) are
  understood in typed text too.
- What it can't read with confidence (numbers in words, or `2 тысячи кофе`, which must not
  be 2 CZK) goes to `POST voice/entry`: Claude (the receipt model, low effort) rewrites it
  into the bot's syntax (`250 кофе`, `+25000 зарплата`, `100 eur обед`; the words stay as
  spoken, `yesterday` when said) or says it isn't an entry; the amount is only ever one
  that was said. The bot parses that line like typed text, so nothing is saved by Claude.
- Not an entry: the transcript and the usual "type it like `250 food`" hint. After
  `/income` the next voice message is income.
- Over 5 minutes (or a file over 4 MB) is refused before it is downloaded. Without
  `ELEVENLABS_API_KEY` on web the bot says "Voice messages are off"; without
  `ANTHROPIC_API_KEY` digits still work and amounts in words get a note saying why.
- The recording lives in memory for one call; neither it nor the transcript is stored or
  logged. Usage: the seconds of audio (kind `voice`, shared with osbot: the same 5-minute,
  20-per-10-minutes and `VOICE_MONTHLY_LIMIT_MINUTES` limits) and, when Claude was asked,
  its tokens (kind `entry`, 60 an hour at most).

Persistent menu (reply keyboard): **📅 Today · 🗓 Week · 📊 Month · 🧾 History · ❓ Help**.

| Command | Does |
|---|---|
| `/start` | welcome, example, shows the menu |
| `/help` | how to use the bot |
| `/add` | asks for an amount |
| `/income [amount note]` | logs income (same as `+25000 salary`); without arguments it asks for the amount |
| `/transfer [amount [from →] to]` | moves money between your accounts (`/transfer 2000 savings`, `/transfer 2000 cash → savings`); picker when the target is missing |
| `/today`, `/week`, `/month` | overview card: total, count, comparison with the previous period (up to the same point in time for the current period), daily average, top categories with bars; the day card lists its entries. ◀ ▶ move between periods, tabs switch day/week/month, the month card has **Export CSV** |
| `/stats` | same as `/month` |
| `/history` | recent expenses, 8 per page; tap a number to edit or delete (delete asks to confirm) |
| `/export [YYYY-MM]` | a month as CSV (UTF-8 with BOM; date, time, amount, currency, category, note) |
| `/subscriptions` | what subscriptions cost a month and a year, each with its cadence and next charge; other recurring payments in one line; 🔄 Refresh, ↗ Open in Budget |
| `/limits` | this month's category limits (Budget → Limits), fullest first: spent of limit, a bar, what's left or how far over, the pace when it heads past the limit; 🔄 Refresh, ↗ Open in Budget |
| `/cancel` | leaves an edit in progress |

Summaries, history and CSV cover **all** spending in Budget (transfers between own
accounts excluded), including what you typed on the web. Days are Budget's
`occurred_on`; the time of day is shown when the expense was recorded on that day
(`--:--` / no time for one entered later for an earlier day).

Only the owner is served (`BOT_EXPENSES_OWNER_ID`); anyone else gets "This is a private
bot." and nothing reaches the web app. New expenses go to Budget's default account (the
first CZK account) in that account's currency, unless typed in another currency (above).

At startup the bot syncs its command list (the menu button), description and short
description via the Bot API, writing only what differs (`expenses_bot/profile.py`); a
failure there is logged and does not stop the bot. A Mini App menu button left in the
owner's chat by an earlier release is put back to the command list.

**Budget Mini App.** `/start` and `/help` end with a **📱 Open Budget** button that opens the
Budget Mini App (`<BOT_EXPENSES_APP_URL>/tg?startapp=budget`: add, this month, recent
entries). Sign-in from Telegram must be switched on in anwar.os Settings → Telegram. Only
over https (no button in dev).

Messages are Telegram HTML (escaped user text), edited in place where possible, every button
tap is answered, and buttons from old messages (including the numeric-id buttons from the
bot's own-database days) get a short "expired" answer instead of spinning.

## How it works

- **aiogram 3, long polling.** No public endpoint. Conversation state is in memory: pending
  category pickers (amount, note, day, currency, kind) and an amount/note edit in progress.
  Buttons carry the Budget transaction id (32 hex digits), period dates, a new entry's
  currency and kind, and a transfer's accounts and amount, so they keep working after a
  restart; only a picker for an entry with a note expires (it says so). Plain expense
  pickers keep their old button format (`pk:`); income and other-currency pickers use
  `np:`, transfers `tf:` / `tu:`.
- **Budget API, no database.** Every read and write is an HMAC-signed HTTP call to
  `http://web:3000/api/internal/budget-bot/*` (`expenses_bot/api.py`, signing in
  `expenses_bot/signing.py`, headers `x-budget-bot-*`). web checks the signature with
  `BOT_EXPENSES_API_SECRET`, acts as the site owner and goes through the Budget module's
  own actions with row-level security on. The API is off (404) until that secret is set,
  and Caddy answers `/api/internal/*` with 404 from the internet.

  | Endpoint | Used for |
  |---|---|
  | `GET setup` | timezone, default account + currency, accounts, expense and income categories (frequent first) |
  | `POST expenses/quick` | `250 food lunch` → saved, or a draft when no category is clear; `currency` (as typed) and `kind: "income"` optional |
  | `POST expenses` | save after a picker tap (same `currency` / `kind`) |
  | `GET expense?id=` · `POST expense/update` · `POST expense/delete` | cards, edits (amount with an optional `currency`), undo, delete; an expense or an income entry, never a transfer leg |
  | `POST transfer` · `POST transfer/undo` | `/transfer`: Budget's transfer between own accounts (or the accounts to pick from), and its undo |
  | `GET expenses/recent?limit&offset` | history pages |
  | `GET expenses/range?from&to[&entries=all]` | CSV (expenses); with `entries=all` income entries too, each with its top-level category and base-currency amount: day/week/month overviews and comparisons |
  | `POST heartbeat` | Bots panel + Docker health |
  | `GET subscriptions` | `/subscriptions`: Budget's recurring expenses with next charge and monthly/yearly cost |
  | `GET limits` | `/limits`: this month's category limits with spent, left and status |
| `POST receipt` | a receipt photo (base64, up to ≈ 4 MB of it) → a draft for the category picker (`src/modules/budget/receipts`; Claude runs on web, 75 s timeout, `expenses_bot/receipt_api.py`) |
| `POST warranty` | 🛡 Add warranty: `{ transactionId, name?, shop?, price?: { minor, currency }, image? }` → the purchase in Warranties linked to that expense, the photo kept in Files as its receipt: `{ id, name, created, endsOn, endsLabel, months, photoSaved, photoError, url }`; a second call returns the same purchase (`created: false`); 404 `gone` once the expense is deleted (`src/modules/warranties/bot-route.ts`) |
| `POST voice` · `POST voice/entry` | a voice message (base64) → its text (ElevenLabs on web, 100 s timeout); a transcript the bot can't parse → one entry line or null (Claude on web) (`src/modules/budget/voice`, `expenses_bot/voice_api.py`) |

- **Errors** are specific (`expenses_bot/errors.py`): anwar.os not answering, signature
  refused (secret mismatch), API switched off, endpoint missing (deploy web), expense
  gone, input refused (Budget's own message), server error.
- **Heartbeat**: every 60 s `POST heartbeat` (shown in the Bots panel, stats source
  `budget-bot`), then it touches `/tmp/expenses-bot.heartbeat`. The Docker `HEALTHCHECK`
  is healthy while that file is younger than 180 s, i.e. while web accepts the signed
  heartbeat (token, secret, network and owner account all work).
- **Logs**: JSON lines on stdout. Message texts and amounts are not logged.
- **Shutdown**: on SIGTERM/SIGINT it stops polling, lets running handlers finish (up to
  7 s), stops the heartbeat and closes the HTTP session.

## Environment

| Variable | Required | Meaning |
|---|---|---|
| `BOT_TOKEN` | yes | token from @BotFather |
| `BOT_EXPENSES_API_URL` | yes | web's internal address, `http://web:3000` in the prod compose |
| `BOT_EXPENSES_API_SECRET` | yes | shared with web, ≥ 32 chars (`openssl rand -hex 32`) |
| `BOT_EXPENSES_OWNER_ID` | yes | your Telegram user id (the compose falls back to `OSBOT_OWNER_CHAT_ID`, the same number for a private chat) |
| `BOT_EXPENSES_APP_URL` | no | default `https://anwar-os.com`; the Budget Mini App button under /start and /help |
| `BOT_VERSION` | no | shown in the heartbeat; the image bakes the build arg (CI passes the commit SHA) |
| `HEARTBEAT_FILE` | no | default `/tmp/expenses-bot.heartbeat` |

Configuration is read from the environment only.

## Run locally

```sh
cd bots/expenses
uv sync
BOT_TOKEN=<test bot token> BOT_EXPENSES_API_URL=http://localhost:3000 \
BOT_EXPENSES_API_SECRET=<same as web's> BOT_EXPENSES_OWNER_ID=<your id> \
uv run python -m expenses_bot
```

Use a **separate test bot** from @BotFather, never the production token: two pollers on
one token fight over updates. web needs `BOT_EXPENSES_API_SECRET` in `.env.local`.

## Tests

```sh
cd bots/expenses
uv run pytest
```

The handlers and the API client run against an in-memory fake of the Budget API served
over HTTP on localhost (`tests/fake_budget.py`, signatures checked the way web checks
them; fixed EUR/USD rates stand in for ČNB). `tests/test_currencies.py`,
`tests/test_income.py` and `tests/test_transfer.py` cover the three newer features.

The web side is covered by `src/modules/budget/bot-api/lib.test.ts` (shared signature
vector, the original amount in the note, account words for transfers),
`db/tests/budget-bot-api.test.ts` (every endpoint, RLS) and
`db/tests/budget-receipt.test.ts` (the receipt endpoint with a scripted Claude).
`tests/test_receipt.py` drives the photo flow (picker, one-tap save, currencies, captions, failures, 🛡 Add warranty) against the fake API plus a canned draft;
`db/tests/warranties.test.ts` covers `POST warranty`.
Voice: `tests/test_voice.py` (the bot's own reading, the flow, refusals, with canned
transcripts), `src/modules/budget/voice/lib.test.ts` (Claude's fields → the entry line,
the call with a scripted client) and `db/tests/budget-voice.test.ts` (both endpoints with
stand-ins for ElevenLabs and Claude).

## The old database

Before it became a Budget front-end the bot wrote to its own schema `bot_expenses`. Its
rows were copied into Budget once (`budget_transactions.import_key` = `bot-expenses:<id>`),
and migration 0053 dropped the schema and its role.

## Deploy

CI builds `ghcr.io/nnnotanwar/anwar-os-bot-expenses:<sha>` for `linux/amd64,linux/arm64`
with `--build-arg BOT_VERSION=<sha>`. The image carries the labels `os.managed=true`,
`os.kind=bot`, `os.name=expenses`, so the ops-agent can list, restart and redeploy it.
The service is in `infra/compose.prod.yml` (profile `bots`), on the `internal` network
(web) and `egress` (Telegram), starting after web is healthy. `.env` on the server needs
`BOT_EXPENSES_TOKEN`, `BOT_EXPENSES_API_SECRET` and `BOT_EXPENSES_OWNER_ID` (or
`OSBOT_OWNER_CHAT_ID`); see docs/DEPLOY.md §13.
