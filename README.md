<div align="center">

# anwar.os

**A personal operating system and a public portfolio in one self-hosted app.**

Tasks, notes, calendar, budget, files and ideas for me; a CV, projects, tools and a
feedback form for everyone else. Two Telegram bots, an installable PWA and a control
panel for the server it all runs on.

[**anwar-os.com**](https://anwar-os.com) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Deploy guide](docs/DEPLOY.md) ·
[Conventions](docs/CONVENTIONS.md)

[![CI](https://github.com/NnnotAnwar/anwar-os/actions/workflows/ci.yml/badge.svg)](https://github.com/NnnotAnwar/anwar-os/actions/workflows/ci.yml)
[![Deploy](https://github.com/NnnotAnwar/anwar-os/actions/workflows/deploy.yml/badge.svg)](https://github.com/NnnotAnwar/anwar-os/actions/workflows/deploy.yml)
[![Infra](https://github.com/NnnotAnwar/anwar-os/actions/workflows/infra.yml/badge.svg)](https://github.com/NnnotAnwar/anwar-os/actions/workflows/infra.yml)
![Next.js 16](https://img.shields.io/badge/Next.js-16-000?logo=nextdotjs)
![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-336791?logo=postgresql&logoColor=white)
![Self-hosted](https://img.shields.io/badge/self--hosted-Hetzner-d50c2d?logo=hetzner&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f46e5)](LICENSE)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/site-home-dark.png">
  <img alt="The public home page of anwar-os.com" src="docs/images/site-home-light.png" width="900">
</picture>

</div>

## On the phone

The private app is a PWA built phone-first: a tab bar (Today · Feedback · Calendar ·
More), a grid of services with option sheets, safe areas for the iPhone home screen.
Every button, field and menu item is at least 44px to the thumb, dialogs open as bottom
sheets you can drag down to close, and inputs are sized so iOS never zooms in.

<p align="center">
  <img alt="Today: date, a ruler of the year and the onboarding checklist" src="docs/images/app-today-dark.png" width="260">
  &nbsp;
  <img alt="Services: every module as a card" src="docs/images/app-services.png" width="260">
  &nbsp;
  <img alt="A service sheet with quick actions" src="docs/images/app-sheet.png" width="260">
</p>

## What's inside

**Public site** (`/`): CV, projects with case studies, ideas, saved links, small tools
that run in the browser (calculator, statistics, Czech net salary for HPP/DPP/DPČ, ČNB
currency converter, password and passphrase generator, cron explainer, ČSN ISO 690
citations, PDF merge/split, image converter, vacation planner with Czech holidays, text from
photo (OCR in English, Czech, Russian and Kazakh), Czech ID checker (IČO with ARES lookup,
rodné číslo, account ⇄ IBAN), UUID & hash, SQL formatter, color contrast, SVG optimizer, unit
converter, background remover for CV photos), an anonymous feedback form and a
contact form for job offers and projects (works without JavaScript).
Support links: Buy Me a Coffee in the footer, after each article and on /tools, and
GitHub Sponsors in the footer and on the repo's Sponsor button. Plain links out, no widget
script.
Search engines get a sitemap and robots.txt, and Bing, Seznam and the other IndexNow engines
are told about new, changed and removed public pages after each deploy and a few minutes
after an edit ([DEPLOY.md, IndexNow](docs/DEPLOY.md#indexnow-bing-seznam-yandex-naver)).
Everything private stays private; what's public is chosen item by item.

**Private app** (`/app`, owner only)

| Module | What it does |
|---|---|
| Today | The day at a glance: calendar, due tasks, reminders and widgets from every module, in your order (Edit Today: drag, hide, reset) |
| Tasks | Lists, due dates, priorities and repeats, typed in plain words; a task with a time is a Telegram reminder at that time |
| Inbox | Capture now, sort later (also the PWA share target; a link can be typed without https://); Put back asks before it deletes what was made from the item; **Sort with AI** suggests where each item goes and a clean title, and nothing is filed until you accept; **forward an email** to `inbox@anwar-os.com` (from your own addresses only) and it lands as "📧 Email" with its PDFs, photos and invites in Files, or as a task / note with `inbox+task@` / `inbox+note@` ([DEPLOY.md §23](docs/DEPLOY.md#23-email-to-inbox)) |
| Notes | Block editor (slash menu, drag handles, checklists, images) that still saves Markdown; on a phone the formatting bar sits above the keyboard; emoji icons, covers, pages inside pages, a trash with restore (a note trashed while open offers it right there) that asks before deleting for good; works offline |
| Calendar | Events, recurrence, reminders and an ICS feed; subscribe to other calendars by ICS link (Shiftella shifts become Work events, kept in sync every 15 min, read-only here); overdue tasks show on today, and birthdays from People as all-day items (not in the ICS feed) |
| Budget | Accounts, categories, monthly limits per category, plans, goals, subscriptions and recurring payments; a money-flow (Sankey) chart from income to spending. A refund (money back in a spending category) lowers that category's spending everywhere: overview, monthly report, limits, flow, the Transactions in/out and the expense bot's totals |
| Weather | Now, the rest of today by the hour and the next days (Open-Meteo, cached) for a chosen place; a Today tile, a line in the morning brief, and osbot's rain / bad-air alerts with their alert windows |
| Transport | Prague public transport, live from PID (Golemio): save the stops you use (search by name, tick the platforms going your way, optionally only some lines, a label like "Home → work" and the hours it shows on Today); line badges in metro, tram and bus colours, the destination, "4 min" and the delay, refreshed every 30 s; a Today tile, `/bus` in Telegram and a line in the morning brief. Private only; needs a free Golemio key |
| Documents | Passports, permits, licences and insurance with expiry reminders; a phone scanner that straightens the card and reads dates and MRZ |
| People | A private address book for staying in touch: photo, tags, birthday (with age when the year is known), how to reach them, how often you want to talk, notes and gift ideas (link, price, given; a gift idea with a link can **Watch price**, and its price then follows the shop's); **Talked today** with an optional note builds a timeline; birthdays in the next 30 days and who is overdue on top, and birthdays in the Calendar. Never public, never in inline mode |
| Maintenance | The recurring grown-up chores (car, home, health, money, admin): every N days / weeks / months / years from the last time, a fixed day each year, or once. ✓ Done logs the date, cost, note and a receipt from Files and moves the next date on (with Undo), and can log the cost in Budget; snooze a week or a month, or skip a cycle. Overdue / Due soon (with document expiries and Budget payments shown read-only, linked to their modules) / Later, by category and the next 12 months. Starter templates for Czech chores (insurance, STK and emissions, the e-vignette, boiler service, smoke detectors, the tax return, asking your employer for the annual tax settlement, the dentist), added only when you tap Add. Telegram reminders before each is due and on the day, with ✓ Done and ⏰ Snooze |
| Tax year | A yearly checklist for the Czech personal income tax (not tax advice, and it files nothing): a few questions say whether your employer's annual settlement (roční zúčtování) may be enough or you probably need to file yourself; the deadlines for the year computed with the weekend and holiday shift (settlement request, paper, electronic, through an advisor); the usual papers (Potvrzení from each employer, pension and life insurance confirmations, donation receipts, mortgage interest…) each with a status and its scans uploaded or picked from Files; Budget's money in for the year by account, category and tag, and payments tagged `#tax-donation`, `#tax-pension`, `#tax-life-insurance`, `#tax-dip`, `#tax-care` or `#tax-mortgage` totalled as candidate deductions you can leave out; the Telegram reminder is Maintenance's tax chore, added and moved to the computed date from here; one PDF for an advisor. Private; birth numbers are refused, never stored |
| Lent & borrowed | What you lent and to whom, and what you borrowed: a thing or money (amount and currency), who (picked from People, or a name kept as typed, with "also add to People"), the day it changed hands, an agreed return day or "remind me after N days" (14 by default), a note and a photo (Files → Lent & borrowed). Lent out / Borrowed / Returned, overdue first in red, money netted per person ("Petr owes you CZK 1,500"); ✓ Returned in one tap with Undo, write it off, or remind again in a week. A person's page in People lists what's still out with them. Money never goes to Budget by itself: "Log the money out / in" records it there when you want. Telegram: `/lent Petr drill`, `/borrowed Anna 500 czk`, 🤝 Lent / ↩ Borrowed under "Save this to…" (a voice note too), and a reminder at 10:00 on the day with ✓ Returned and ⏰ 1 week |
| Trips | One page per trip: destinations and dates, a day-by-day plan (transport, stays, activities with times, addresses, booking references and links), tickets and bookings kept in Files → Trips, a documents check (a passport that runs out within 6 months of the return, or any number you set, gets a warning; numbers are never shown), a packing list with Weekend / Beach / Winter or your own templates, the budget planned against Budget expenses tagged with the trip's tag (`#lisbon`, converted to the base currency), and the forecast at each destination once the trip is within reach; an all-day span in Calendar that follows the trip's dates. Private only |
| Parcels | Parcels on the way: add a tracking number (carrier detected from the number where its format is reliable) with what's inside, and see the status, the history, the pickup point and the deadline to pick it up, with a link to the carrier's own tracking page. Česká pošta updates by itself, Zásilkovna/Packeta and DHL with their API keys; PPL, DPD, GLS and others by hand (Arrived, Picked up). Ready for pickup first, picked-up parcels archived; a Today tile while any are on the way. In Telegram: send a number or forward the shipping email or SMS → 📦 Parcel, `/parcel`, `/parcels`, and a message when a status changes. Private only |
| Warranties | What you bought and until when it's covered: shop, purchase date, price, the warranty length (24 months by default, the Czech statutory period; 1, 2, 3 or 5 years, any number of months, or an end date), serial number and notes, with the receipt, invoice, warranty card and manual kept in Files → Warranties and the Budget expense it was paid with. Active (soonest end first: ending within 30 days and open claims on top) and Expired; "Where's the receipt?" search with the receipt one tap away on every row. A claim log per purchase (when, what happened, repaired / replaced / refunded / rejected). Telegram reminders 30 and 7 days before a warranty ends, `/warranty Dyson` for its dates and receipt, and 🛡 Add warranty in the expense bot after a receipt photo is saved |
| Price watch | Paste a product link (Datart, any shop that lets bots in and publishes its price as structured data: JSON-LD `Product` / `Offer`, OpenGraph product tags or microdata) and the price, currency, stock, name and picture are read from the page, then checked again every 6–12 hours. A step chart of the price history, the lowest price and the change since you started; a Telegram alert on any drop, only below your target price, or only when it's back in stock (per watch), once per new price. Polite: an honest User-Agent (`AnwarOSPriceWatch`), each shop's robots.txt, one page per shop at a time, at most 50 watches, and never anything that gets around a bot wall: a shop that blocks it or only shows the price with JavaScript is listed as **Price unavailable — check manually** with its link (in December 2026 Alza, IKEA and Allegro, which now runs Mall and CZC, all did). Gift ideas in People can be watched too. Private only |
| Habits | Daily habits on chosen weekdays with streaks, ticked off on Today or in Telegram |
| Journal | One line a day with a mood; a year heatmap, and on a phone a date field to open any past day |
| Analytics | Views of the public site without cookies; on a phone the 90-day chart groups by week and a tap shows the count; a Shiftella tab with how many devices open the Shiftella app (platforms, countries, systems, app versions), from Shiftella's anonymous counts, and a Health view next to it: whether its website and backend are up with 30 days of checks (a check older than 15 minutes reads **No fresh data**, never up; days with too few checks show as gaps), outages, anonymous app errors by cause with their stack, scheduled jobs, and the database's security self-check |
| Files | Knowledge base: folders, uploads to object storage (the upload tray stays while you open other folders and says where each file goes; cancel or retry a file), markdown documents. Images and PDFs preview inline, HEIC photos too where the browser can show them (Safari), and Open shows a file in a tab of its own (every page of a PDF on iPhone). Search by contents: the text in PDFs, scans and photos is read on the server after upload (PDF text, OCR in Czech, English and Russian), and Files search and ⌘K find a file by a word in it, with the passage highlighted. Each file shows whether its text was read, with Re-run; Ops → Server indexes files uploaded before. Files in Documents (ID scans) are never read. Deleting a file that's attached elsewhere (a tax paper, a warranty, a trip…) asks first and names where it's used |
| Links, Ideas, Projects, CV | Private by default, publish item by item to the public site; the CV can be imported from a LaTeX résumé, and on a phone its live preview opens in a sheet |
| Goals | A few goals per year, counted by a number or by linked tasks and projects; progress on Today |
| Books & films | What you read and watch: books (pages with a progress bar), films and series (season and episode), with want / in progress / done / dropped, a 1–5 star rating (or tap the stars on an unrated done card), dates, notes, tags and a link; done grouped by year with a count and average rating ("2026: 14 books, 31 films · ★ 4.2 avg · 18 rated"), or sorted Top rated; starting a finished one again keeps its old finish date in the notes; delete with Undo; covers, authors and years looked up when adding (Open Library, Wikidata, TVmaze; no keys, and it works without them); private, except what's in progress on `/now` |
| Feedback | Complaints and suggestions from the public form, with status; a Contact tab for job offers and projects, answered by email |
| Ops | Server control panel: status, logs, restart and deploy of each service; files storage check, a monthly restore drill of the backups, and the last IndexNow submission to search engines |
| Bots | Telegram bot stats and settings |
| Assistant | Claude with your data: ask about tasks, calendar, money and notes, or have it add things (every change waits for your confirm); also reads receipt photos and sorts the Inbox; a monthly spending cap |
| Monthly report | The month in numbers against the month before: spending by category, subscriptions, tasks, captures, site views; as a page, a PDF in Files → Reports, and on the 1st in Telegram. The month in progress is compared with the same days of the month before ("December 1–22 against November 1–22"); a month that is over, whole month against whole month |

**Everywhere:** ⌘K palette (jump, search every module, create; every search ignores accents and case, so "najemni" finds "Nájemní"), light, dark or scheduled theme (fixed hours or sunset to sunrise, no flash on load),
passkeys and two-factor sign-in, an offline page, and the same UI on desktop and phone.
One set of motion throughout: sheets follow the finger, rows glide to their new place, the
chosen tab slides over, ticks and charts draw themselves, key figures roll to their new
value and a refused field shakes its head once; all of it off with the system's "reduce motion".

**Telegram bots** (`bots/`, Python + aiogram)

- **osbot**: forward anything to save it as a task, note, link, idea, calendar event, book or film
  (`/event Dentist tue 14-15:30`, with ↩ Undo); voice messages
  (up to 5 minutes, Russian, Czech or English) are transcribed by ElevenLabs and go straight
  to the assistant, with the transcript shown and 📥 Save instead to keep it as a task, note
  or anything else; a photo goes there when captioned `/ask` (seen for that answer only, never stored); `/ask` the AI
  assistant (one ongoing chat, shared with the app; every change waits for ✅ Confirm,
  `/new` starts over); `/find` searches the whole app (a number opens the result); inline mode, owner only: `@osbot coffee` in any chat shares a link, a published note, a public project, `/cv` or `/now` as its URL, or a private note, idea or task as text (never documents, maintenance, trips, price watches, warranties, parcels, files, budget, journal, inbox, feedback, people or lent & borrowed); `/today`;
  `/habits` with one-tap check-offs and habit reminders; `/goals` with progress bars and
  +1 / Set… for goals that count a number (and a goals line in the brief and the weekly
  review); `/reading` with the books, films and series in progress (Page…, +1 ep, ✓ Done
  with a star rating), and "Save as book / film" for a forwarded title; maintenance reminders before a chore is due and on the day (✓ Done with ↩ Undo,
  ⏰ 1 week / 1 month), and a 🔧 line in the brief and the weekly review; price watch: send a product link and tap
  🏷 Watch price, or `/watch <link> [target price]`, then `🏷 Sony WH-1000XM6 · 7 990 Kč (−1 000, lowest so far) · Alza`
  when it drops, falls below the target or is back in stock (↗ Open, ⏸ Stop watching); parcels (a tracking number or a forwarded shipping SMS → 📦 Parcel, `/parcel`, `/parcels`, and `📦 Headphones · Ready for pickup at Z-BOX Anděl · until 28 Dec` when a status changes, with ↗ Track and ✓ Picked up); lent & borrowed:
  `/lent Petr drill` and `/borrowed Anna 500 czk` (the first words are matched against People,
  the rest is what; an amount with a currency is money), the same as 🤝 Lent / ↩ Borrowed under
  "Save this to…" (also for a voice message, after 📥 Save instead), a reminder at
  10:00 when something should be back (✓ Returned with ↩ Undo, ⏰ 1 week, ↗ Open) and a
  "🤝 3 things lent out (1 overdue)" line in the weekly review; calendar reminders with
  snooze; a reminder at a task's time (✓ Done, ⏭ Tomorrow, 💤 snooze, each with ↩ Undo); new-feedback and contact-form alerts; `/week` and the Sunday
  review; `/month` and last month's report (with its PDF) on the 1st; the weather in
  the morning brief; "rain in 30 minutes" alerts (`🌧 Light rain in ~30 min · 16:45–18:00, up to 2 mm · 12°`,
  ❄️ snow, ⛈ storms, from Open-Meteo's 15-minute forecast) and `😷 Air is getting bad · AQI 85 (very poor) from 18:00`
  once a day, only inside the alert windows set on the Weather page (weekdays 07:00–09:30 and 16:00–20:00 by default,
  also the hour before a calendar event with a place, never 22:00–07:00), once per shower, with ↗ Forecast and 🔕 Mute today; and a short AI "Plan for today" under it (2–4 lines Claude writes once
  a day from the brief's calendar, shifts, tasks, habits, weather and money; switch it off in
  Settings → Telegram); on work days (a Work event in the calendar) the shift's closing
  checklist at 22:20, ticked off in Telegram and reset each day (`/closing`); birthdays from
  People 3 days ahead and on the day at 10:00 with the gift ideas, a Saturday "time to catch
  up" card with 💬 Talked today buttons, a birthday line in the brief, and `/people Anna` for
  someone's birthday, contacts and gift ideas; 30 and 7 days before a warranty ends (10:00) a
  `🛡 Warranty on Dyson V12 ends in 30 days` card with 🧾 Receipt and ↗ Open, and
  `/warranty Dyson` for a purchase's dates and receipt; `/bus` (or `/tram`) with the next departures
  from the saved Prague stops (a button per stop, 🔄 Refresh) or `/bus Anděl` for any stop,
  and the first stop's next departures in the brief; the evening
  before a trip (18:00) a card with the packing progress, the first thing on the plan and any
  document warning, and during a trip its day ("Day 3 of 8") and today's plan in the morning
  brief. Talks to
  the app only through an HMAC-signed internal API.
- **Expense bot**: type `250 coffee`, pick a category, done. Every expense is a Budget
  transaction; day / week / month summaries, history and CSV export. Other currencies
  (`12 eur lunch`, `$5`) go to an account in that currency or are converted at the ČNB
  rate; `+25000 salary` logs income; `/transfer 2000 savings` moves money between
  accounts. A receipt photo is read by Claude on the web side (total, shop, date, a
  category) and lands in the same category picker, the guess ticked first: one tap saves
  it (a caption like `250 food` wins; the photo isn't stored unless you then tap
  🛡 Add warranty, which adds the purchase to Warranties with the photo as its receipt). A voice message
  ("двести пятьдесят кофе", "plus 25000 salary") is transcribed and handled like the typed
  line. On work days it asks for the day's tips at 23:30 and saves the reply as income.

**Telegram Mini Apps** (`/tg`, opened from the bots): each bot has its own small screen
inside Telegram, in the app's look and following Telegram's light or dark theme, with
Telegram's own main and back buttons.

- **Budget** (expense bot, `/tg/budget`): quick add with money out / in, category chips
  (most used first), note, date and an account picker when accounts use more than one
  currency; this month against last month, category bars and limits with what's left;
  recent transactions, tap to edit or delete.
- **Today** (osbot, `/tg/today`): today's and overdue tasks (tick, move to tomorrow, quick
  add), today's calendar, habits as tick buttons with streaks, active goals with +1.
- **Inbox** (osbot, `/tg/inbox`): sort the inbox one card at a time into a task, note,
  link, idea or event, delete it (with Undo) or skip it; swipe right for the likely
  destination, left to delete, or tap the buttons. Opened from Today's header or
  **📱 Open Inbox** under a "Saved to Inbox" message.
- **Quick note** (osbot, `/tg/note`): an optional title and the text, saved as a private
  note with Telegram's main button; then "New note" or open it in anwar.os.
- **Trip** (osbot, `/tg/trip`): the trip under way or the next one, "Day 3 of 8", the
  day's plan (address opens in maps, booking reference copies with a tap), the day's
  tickets, the packing list to tick off, and any passport or ID warning.
- **Maintenance** (osbot, `/tg/maintenance`): what's overdue and due soon, ✓ Done (with
  Undo) or ⏰ snoozed a week or a month; tap for the schedule, last done and notes.
- **People** (osbot, `/tg/people`): upcoming birthdays with gift ideas, who's due a
  catch-up (💬 Talked, with an optional line), and a search to call or message anyone.
- Trip, Maintenance and People open from Today's **More** (⋯) sheet and from
  **📱 Open …** buttons on the bot's trip, maintenance and birthday / catch-up messages.
- Each has "Open full app ↗" to the same section in the browser. Signing in is off until
  you switch on **Settings → Telegram → Sign in from Telegram**: then your Telegram account
  is the way in (Telegram's signed launch data, checked against the bot's token and your
  user id; no passkey or 2FA step). Setup: [DEPLOY.md §22](docs/DEPLOY.md#22-telegram-mini-apps).

## Architecture

```mermaid
flowchart LR
  user([Browser / PWA]) -->|HTTPS| caddy
  tg([Telegram]) <--> bots
  mail([Email to inbox@]) --> cf[Cloudflare Email Worker]
  cf -->|signed| caddy
  subgraph server [Hetzner CAX · Docker Compose]
    caddy[Edge Caddy<br/>TLS for every site] --> web[Next.js 16<br/>web]
    caddy --> spa[Static sites<br/>e.g. Shiftella]
    web --> db[(PostgreSQL 17<br/>row-level security)]
    bots[osbot · expense bot] -->|signed internal API| web
    web -->|signed| ops[ops-agent<br/>Go · Docker socket]
  end
  web -->|presigned URLs| s3[(Object Storage<br/>files + encrypted backups)]
  gh([GitHub Actions]) -->|multi-arch images · deploy over SSH| server
```

- **Security first:** the app connects as `os_app`, which can't bypass RLS; every query
  runs as the viewer and every table is owner-scoped (`db/tests` tries to break it).
  Sign-up is closed; the owner signs in with a password plus TOTP, or a passkey (and,
  when switched on, from the bots' Telegram Mini Apps).
  Nonce-based CSP, security headers at the edge, rate limits stored in Postgres.
- **Modules** live in `src/modules/<id>/` and plug in through one manifest: routes,
  widgets, search, quick-create and typed actions (also what the bots call).
- **One server, several projects:** a shared edge Caddy owns 80/443; each project joins
  the `edge` network or ships a static build. Nightly `pg_dump` encrypted with `age`
  goes to object storage; restores are drilled.
- **Deploys:** every push to `main` runs CI (unit, DB/RLS, Playwright, bots, Go), builds
  arm64 + amd64 images to GHCR and deploys by commit sha, with automatic rollback when
  the new release fails its health check.

## Stack

Next.js 16 (App Router, Cache Components, React 19.3) · TypeScript · Tailwind CSS 4 ·
shadcn/ui on Base UI · Phosphor icons · PostgreSQL 17 · Drizzle ORM · Better Auth
(TOTP, passkeys, Google link-only) · Vitest · Playwright · Python 3.12 + aiogram 3 ·
Go 1.25 · Docker Compose · Caddy 2.10 · GitHub Actions · Hetzner Cloud + Object Storage

## Repository

```
src/app/            routes: (public) site, (private)/app, api/internal for the bots
src/modules/        one folder per module (manifest, actions, routes, widgets)
src/core/           auth, module system, signed internal APIs
db/                 migrations, init roles, RLS tests
bots/               osbot and the expense bot (Python)
services/ops-agent/ the control panel's Docker agent (Go, stdlib only)
infra/              compose, edge Caddy, bootstrap, deploy, backups, the Email Worker
docs/               architecture, deploy guide, conventions
```

## Local development

Requirements: Node 24+, pnpm 10, Docker. Bots need Python 3.12 and uv; the agent needs Go.

```bash
pnpm install
cp .env.example .env.local         # set BETTER_AUTH_SECRET (openssl rand -base64 32)
pnpm db:up                         # Postgres 17 on localhost:55432
pnpm db:migrate
pnpm owner:create you@example.com  # sign-up is disabled; this creates the owner
pnpm dev                           # http://localhost:3000
```

| Command | What it does |
|---|---|
| `pnpm dev` / `pnpm build` | Dev server / production build |
| `pnpm lint` / `pnpm typecheck` | ESLint / route types + `tsc` |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm test:db` | Database, RLS and internal-API tests, each run in a fresh throwaway database on the local Postgres (your dev data is never touched) |
| `pnpm e2e` | Playwright end-to-end suite on a production build |
| `pnpm db:generate` / `pnpm db:migrate` | Create / apply migrations |
| `pnpm owner:create <email>` | Create or promote the owner account |

Deploying to a fresh server, step by step: [docs/DEPLOY.md](docs/DEPLOY.md).

## License

[MIT](LICENSE) © 2026 Anuar Kairulla. Content on anwar-os.com (CV, texts, case
studies) is not part of the code license.
