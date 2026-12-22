# anwar.os — Architecture

Anwar's personal operating system and public face: CV, projects, ideas and useful
links for visitors; notes, files, calendar, tools and a control panel for his
Telegram bots and projects for himself. Everything runs on his own Hetzner server
under his own domain.

_v2 · 2026-11-16. Changed from v1: self-hosted on Hetzner with plain Postgres and
Better Auth instead of Supabase + Vercel; new modules (CV, ideas, files, feedback,
calendar, tools, bots, ops control panel); roadmap rewritten._

---

## 1. Principles

1. **Own the stack.** One server, one domain, Docker Compose. No managed platform
   is required to run the site; external services are optional add-ons.
2. **Modules, not features.** Every capability is a folder in `src/modules/<id>`
   with one manifest. The shell (nav, ⌘K, Today widgets, search) reads manifests and
   never reaches into module internals. *(Implemented in phase 0.)*
3. **Multi-user from row one, enforced by Postgres.** Every table has `owner_id` and
   row-level security. The app connects as a role that cannot bypass RLS, so a bug in
   a query can't leak another user's rows.
4. **Actions are the API.** Module operations are typed actions (zod in, result out,
   LLM-readable description). UI, Telegram capture, the AI assistant and MCP all call
   the same actions.
5. **The internet-facing app never holds root.** Container control goes through a
   small internal agent with a whitelist, never by mounting the Docker socket into
   the web app.
6. **Boring and recoverable.** Nightly encrypted backups that are actually restored
   in a test, infrastructure as files in the repo, one command to rebuild the server.

---

## 2. Stack

| Concern | Choice | Notes |
|---|---|---|
| Web app | Next.js 16 (App Router, Cache Components), TypeScript | unchanged from phase 0 |
| UI | Tailwind 4, shadcn/ui (Base UI), cmdk | design tokens in `globals.css` |
| Database | PostgreSQL 17 (container) | one instance: app schema + one schema per bot |
| Data access | Drizzle ORM + postgres.js | schema in TS; RLS/functions in SQL migrations |
| Auth | Better Auth (email + password, `two-factor`, later `anonymous`) | sessions stored in Postgres |
| Files | S3-compatible: Hetzner Object Storage (prod), MinIO (local) | see open decision 2 |
| Bots | Python 3 + aiogram, one container per bot | read/write their own schema |
| Reverse proxy / TLS | Caddy | automatic Let's Encrypt certificates |
| Container control | `ops-agent` (internal service, §8) | the only thing with the Docker socket |
| CI/CD | GitHub Actions → images in GHCR → deploy on server | |
| Tests | Vitest (unit + RLS integration against real Postgres), Playwright (flows) | pgTAP tests ported to Vitest |

### What changes from phase 0

| Phase 0 (Supabase) | v2 (own Postgres) |
|---|---|
| `@supabase/ssr` clients, `getClaims()` | Better Auth `auth.api.getSession()` in the DAL, cookie check in `proxy.ts` |
| `auth.uid()` in policies | `app.current_user_id()` reading `current_setting('app.user_id')` |
| `auth.users` | Better Auth tables (`user`, `session`, `account`, `two_factor`) |
| Supabase TOTP MFA | Better Auth `two-factor` plugin (TOTP + backup codes) |
| `supabase db reset` / `supabase test db` | `docker compose` Postgres, `drizzle-kit migrate`, Vitest RLS suite |
| Vercel previews | none by default; local compose mirrors prod (open decision 4) |

The module contract, shell, design system and Notes UI stay as they are. Only the
data layer under `actions.ts` and the auth layer change.

---

## 3. Infrastructure

```
                 DNS: anwar.<tld>  A/AAAA → server IP
                                │
┌───────────────────────────── Hetzner VPS (Ubuntu LTS) ─────────────────────────────┐
│  ufw: 22 (keys only), 80, 443        unattended-upgrades        fail2ban            │
│                                                                                     │
│  edge caddy ──► web (Next.js, :3000) ──► postgres (:5432, internal network only)    │
│                  │                         ▲   ▲                                    │
│                  └─(HMAC)─► ops-agent ─────┘   │ docker.sock (agent only)           │
│                                                │                                    │
│  bot-expenses (aiogram) ───────────────────────┘  bot-osbot (alerts, capture) ...   │
│                                                                                     │
│  backup (cron): pg_dump → age-encrypted → off-site (Storage Box / Object Storage)   │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

- **Server size:** the stack is light (Next ~300 MB, Postgres ~200 MB, each bot
  ~60 MB, Caddy ~30 MB). A 4 GB ARM or x86 instance is enough; 8 GB gives headroom
  for builds and a second project (memory is capped per service with `mem_limit`).
- **Several projects per server:** ports 80/443 belong to a shared edge stack
  (`infra/edge`, one Caddy). Each project joins the external `edge` network under
  its own alias and drops a site file into `/opt/edge/sites`; static SPAs are
  served from `/srv/sites/<project>` (docs/DEPLOY.md §18).
- **Provisioning as code:** `infra/` holds `compose.prod.yml`, `edge/`, a
  `bootstrap.sh` that hardens a fresh Ubuntu box (user, SSH keys only, ufw,
  unattended upgrades, Docker), and the backup script. Rebuilding the server is
  bootstrap → copy `.env` → `docker compose up -d` → restore last dump.
- **DNS:** apex `anwar.<tld>` for everything (public and `/app` share one origin, so
  auth cookies stay simple). Optional `status.` subdomain later.
- **Secrets:** a root-only `.env` on the server, never in git. CI only gets a
  deploy key scoped to pulling images.
- **Backups:** nightly `pg_dump` + object-storage sync, encrypted with `age`, kept
  7 daily / 4 weekly / 6 monthly. A monthly CI job (`restore-drill.yml`,
  `infra/backup/drill.sh`) restores the latest dump into a throwaway Postgres,
  checks migrations, RLS and row counts, runs the RLS suite against it and
  reports to Ops → Server (osbot alerts on failure). It decrypts with its own age
  key (a second backup recipient, a GitHub secret); the owner's key stays offline
  and GitHub holds no storage key (web hands it a 15-minute link). Untested
  backups don't count.
- **Deploys:** push to `main` → Actions builds `ghcr.io/nnnotanwar/anwar-os-web:<sha>`
  → SSH step runs `docker compose pull web && docker compose up -d web` with a
  healthcheck gate. Bots deploy the same way, or from the control panel (§8).

---

## 4. Zones and routes

**Public** (anyone, mostly static):

| Route | Content |
|---|---|
| `/` | landing: who Anwar is, featured projects, latest public ideas |
| `/cv` | résumé from structured data; print stylesheet = clean PDF |
| `/projects`, `/projects/[slug]` | showcase and case studies; links to live demos |
| `/writing`, `/writing/[slug]` | notes the owner published from Notes; RSS `/writing/feed.xml` (also `/feed.xml`), Atom `/writing/atom.xml` |
| `/now` | "what I'm doing now", built from his data: intro and place (Now page settings), this year's goals marked "Show on /now" with progress, "Reading now" / "Watching now" (books, films and series in progress; each can be hidden), projects being built, latest writing, optionally a habits aggregate. Goals reach it only through `app.now_goals()` (title and progress, never the why), books and films only through `app.now_media()` (kind, cover, title and author; never notes, ratings or dates) |
| `/ideas` | ideas he chose to publish, with status |
| `/links` | curated public bookmarks |
| `/tools/*` | browser tools: calculator, statistics, Czech net salary, ČNB currency converter, passwords, cron, ISO 690 citations, PDF, images, vacation planner, OCR, Czech IDs, UUID & hash, SQL, color contrast, SVG, units, background remover |
| `/feedback` | complaints and suggestions to Anwar, anonymous allowed |
| `/contact` | job offers and projects: name, email, optional company, topic; Anwar answers by email. Works without JavaScript (plain POST, 303 to `/contact/sent` or `/contact?error=<code>`) |

**404s for case studies and articles.** `/projects/[slug]` and `/writing/[slug]` render
inside `<Suspense>` (static shell, and a `<Link>` prefetch carries the whole page for
the card-to-hero morph), so their own `notFound()` runs after the stream has started:
200 with `noindex`. `dynamicParams = false` isn't available with Cache Components and
would need a rebuild per publish, and an `await` above the boundary would give up the
shell. So `proxy.ts` answers first: a slug that isn't published is rewritten to the
site's 404 page with a real 404 status (`src/lib/published-slugs.ts`, read in
`src/core/published-slugs.ts`). The proxy can't use `"use cache"` or tags, so it keeps
its own set of published slugs per kind: a hit costs no query; a miss is read again
(at most once a second) before the 404, so a just-published page is never refused;
every write that drops the public cache (`dropPublicCache`) bumps a counter on
`globalThis`, so an unpublished or deleted page is a 404 on the next request. That
counter assumes the proxy runs in the app's Node process (`next start`, the
standalone server); if not, a 60 s TTL bounds the stale window. A failed read lets
the request through to the page.

**Private** (`/app`, owner only): Today, notes, ideas, goals, books & films, documents, people, maintenance, tax year, price watch, warranties, parcels, lent & borrowed, transport, links, files, calendar,
feedback inbox (Feedback · Contact tabs), projects, bots, ops, tools with saved results, settings.

**Signed machine endpoints** reachable from the internet (the bots' `/api/internal/*` are
not: the edge answers 404): `/api/ops/restore-drill/*` (GitHub Actions) and
`/api/inbound/email` (the Cloudflare Email Worker behind `inbox@`, `infra/cloudflare/
email-inbox`; sender allow-list and DMARC checked in the Worker and again in
`src/modules/inbox/email.ts`). Both go through `src/core/internal-api.ts` with their own
secret and are off (404) without it.

---

## 5. Auth

- **Better Auth** with email + password and the `two-factor` plugin (TOTP + backup
  codes). Sessions live in Postgres; cookie is `httpOnly`, `secure`, `sameSite=lax`.
  Config in `src/lib/auth-config.ts`.
- **Passkeys** (`@better-auth/passkey`, table `auth.passkey`): discoverable, user
  verification required, so a passkey sign-in counts as two factors and skips the
  TOTP step. rpID = hostname of `BETTER_AUTH_URL` (never an IP address).
- **Google** (optional, `GOOGLE_CLIENT_*`): link-only. Connected from Settings while
  signed in (verified Google email required); a Google sign-in never creates a user
  or links by email. 2FA is still enforced after it (an after-hook on the OAuth
  callback, since the 2FA plugin only guards password routes). ID-token sign-in is
  closed.
- **Recent sign-in:** adding or removing a passkey, connecting/disconnecting Google,
  turning 2FA off, reading the TOTP secret, new backup codes and a password change
  need a session younger than one hour (`session.freshAge`), on Better Auth's own
  `/api/auth/*` routes too (`FRESH_SESSION_PATHS` in `src/lib/auth-config.ts`);
  Settings offers "Confirm it's you" (sign out and back in).
- **Sign-up disabled.** The owner is created by `pnpm owner:create` (as in phase 0).
  `user.role` ∈ `owner | demo | user`, writable only by the server.
- **Demo mode (later):** Better Auth `anonymous` plugin creates throwaway users with
  role `demo`; a nightly job deletes them and cascades their rows.
- **Personal API tokens** (`core_api_tokens`): Bearer access for `/api/mcp` and
  `/api/v1/*` only, read or read+write, hashed, revocable, rate-limited; a
  token request sets `app.api_token_id` (no access to the token table) and is
  read-only in Postgres without the write scope. [API.md](API.md).
- **Checks:** `proxy.ts` does a cheap cookie presence check to redirect `/app` for
  signed-out visitors; the DAL (`requireViewer`) validates the session against the
  database on every request. RLS is the final guard.

---

## 6. Data model and RLS

### Roles and per-request identity

| Postgres role | Used by | Rights |
|---|---|---|
| `os_migrator` | migrations only | owns schemas and tables |
| `os_app` | the web app at runtime | DML on app tables; **no BYPASSRLS** |
| `bot_<name>` | each bot | only its own schema |
| `os_readonly` | backups, stats views | SELECT only |

Every database call from the app runs inside `withViewer(viewerId, tx => …)`, which
opens a transaction and runs `select set_config('app.user_id', $1, true)`. Policies
use `app.current_user_id()`:

```sql
create function app.current_user_id() returns text
language sql stable as $$ select nullif(current_setting('app.user_id', true), '') $$;

create policy "notes: own rows" on notes_notes for all to os_app
  using (owner_id = app.current_user_id())
  with check (owner_id = app.current_user_id());
```

Because the setting is transaction-local, a pooled connection can never carry one
viewer's identity into another request.

### Conventions (unchanged)

Every module table has `id`, `owner_id` (FK to `user`, cascade), `created_at`,
`updated_at` (trigger), an `(owner_id, …)` index for list queries, RLS on, and a
module prefix (`notes_*`, `links_*`). Money is integer minor units + ISO currency.

### Public writes

The feedback form is one of the anonymous writes. It goes through
`app.submit_feedback(...)`, a `security definer` function in a non-exposed schema
that validates lengths, checks the rate-limit table, and inserts with
`owner_id` = the site owner. `os_app` can execute it without a viewer; it cannot
insert into `feedback_items` directly.

The contact form (`/contact`) works the same way through `app.submit_contact(...)`
(`contact_messages`, rate-limit log `contact_submissions`: 3 per 10 minutes and 10
per day per keyed IP hash; archived messages are deleted after 12 months). It must
work without JavaScript, so instead of the feedback form's proof of work it carries
a signed token rendered into the page per request (`<nonce>.<issued>.<HMAC>`,
refused within 3 s of issue or after 2 h, each nonce accepted once). The form posts
to a server function: with JavaScript it returns the next form state (errors keep
what was typed); without it the server redirects (Post/Redirect/Get), because a
Cache Components page doesn't render `useActionState`'s form state into the HTML of
a no-JS POST. Nothing personal goes into the URL.

Page views are the other one: the public layout's beacon posts to `/api/a`,
which drops Do-Not-Track/GPC, bots, unknown paths and the signed-in owner, and
calls `app.record_page_view(path, referrer_host, device, country)` (security
definer: path allowlist incl. "slug is published", hostname/device/country
checks, a global 600-a-minute budget). It only increments a daily counter in
`analytics_daily`; no IP, user agent, cookie or visitor id is stored anywhere.

### Search

`search_documents` (module, entity id, title, body, `tsvector` with the `simple`
config because content mixes EN/CS/RU) kept in sync by triggers; ⌘K queries it.
`pgvector` embeddings are added to the same table in the AI phase.

**Text inside files** (`src/modules/files/text-index.ts`, `lib/extract.ts`,
`lib/ocr.ts`). `files_text` keeps one row per file: status (pending, indexed,
failed, skipped), how it was read (`text`, `pdf`, `ocr`), a reason, and up to
200,000 characters. Owner-only RLS like the other files tables.

- **Reading**, on the web server and nowhere else: plain text files as they
  are; PDFs with pdf.js (`pdfjs-dist`), page by page; a page with no text layer
  (a scan) has its largest image read by OCR; images by OCR. OCR is
  tesseract.js (Tesseract's LSTM engine compiled to WebAssembly, in a worker
  thread) with Czech, English and Russian; the language data is the
  `@tesseract.js-data/*` packages copied to `public/ocr` (`scripts/ocr-assets.mjs`).
  Limits (`lib/text-search.ts`): 50 MB PDFs, 20 MB images, 500 PDF pages,
  20 scanned pages, 40 megapixels, 3 minutes a file, 3 tries.
- **When**: an upload adds a pending row in its transaction and wakes the
  indexer after the commit; the upload itself never waits. The indexer is an
  in-process queue (like IndexNow's): one file at a time, owner by owner as
  that owner (`actAs` + RLS), claimed with `for update skip locked` and a
  15-minute stale claim, so a restart or a second instance can't read a file
  twice. `register()` in `src/instrumentation.ts` starts it 30 s after boot for
  whatever was left pending. One OCR worker (~150-200 MB) lives while there is
  work and is terminated when the queue is empty.
- **Search**: the `app.files_text` text search config is `simple` with
  `unaccent` (Czech without diacritics, Russian, numbers like an IBAN), a GIN
  index on `app.files_text_tsv(content)`, prefix matching (`'najem':*`), and
  `ts_headline` for the passage. Files search and ⌘K add these matches (a
  Contents chip, the snippet highlighted without accents).
- **Personal documents**: a file in `documents_files` or anywhere under the
  top-level Documents folder (`app.files_is_personal()`) is never downloaded or
  read (skipped, "Personal document"); a trigger on `documents_files` and the
  move action wipe text the moment a file becomes one; the search query
  filters them out again, so an ID or passport number can't reach a snippet.
- **Not Claude**: OCR could go to the Claude API (better on handwriting and
  bad photos), but these are leases, bank letters and scans: they stay on the
  server, and the local quality on typed text is good. Nothing is sent.

---

## 7. Modules

| Module | Zone | What it does | Phase |
|---|---|---|---|
| **notes** | private, opt-in public | autosaving notes, pin, filter, search; one-tap publish to `/writing` + RSS/Atom | ✅ 0 |
| **cv** | public + editor | experience, education, skills, languages as structured rows; `/cv` page, print/PDF | 3 |
| **projects** | public + private | showcase with case studies; private side links each project to its services in ops | 3 |
| **ideas** | private, opt-in public | backlog with status (raw → exploring → building → shipped / dropped), tags, publish toggle | 3 |
| **goals** | private | a few goals per year, measured by a number (+1 in one tap) or by the tasks and projects linked to them; progress under the year ruler on Today; Goal picker in the task and project editors | 6 |
| **media** | private, in-progress items on `/now` | books & films: one list of books, films and series (want / in progress / done / dropped), 1–5 stars, dates, pages or season/episode, notes, tags, link and cover; done by year with counts. Metadata looked up on the server when adding (`"use cache"`, 5 s timeout, never required): Open Library for books, Wikidata (CC0) for films, TVmaze (CC BY-SA, credited) for series, all keyless. Covers are plain `https:` images (img-src already allows them). In-progress items reach `/now` through `app.now_media()` unless hidden one by one or with the section switch; osbot `/reading` and Save as book / film | 7 |
| **journal** | private (owner only) | one line a day with a mood (1–5): today on the page and the Today widget, a GitHub-style year of moods, search, edit/delete any day; osbot asks "How was today?" in the evening (default 21:30, Journal settings); days written, average mood and best/worst day in the monthly report | 7 |
| **documents** | private only | passport, residence permit / visa, ID, driving licence, insurance: expiry dates with status, Renewed (old dates kept as history), scans in Files → Documents; osbot cards at 10:00 owner time 90 / 30 / 7 days ahead, on the day and once expired (late once if missed, never a superseded one), with Remind tomorrow; Today tile, badge within 30 days. No document numbers, nothing public | 6 |
| **people** | private only | personal CRM: people with photo (Files → People), tags, birthday (year optional), contact methods, cadence, notes, gift ideas and a contact timeline (Talked today); upcoming birthdays and overdue people; birthdays derived into Calendar (never stored there, not in the ICS feed); osbot birthday cards (10:00, 3 days ahead and on the day, with gift ideas), the Saturday catch-up nudge, a brief line and `/people`. Never public, never in inline mode, sitemap or IndexNow | 6 |
| **maintenance** | private only | recurring chores (car, home, health, money, admin, other): every N days / weeks / months / years from the last time, a fixed day each year, or once; Done (date, cost, note, receipt from Files, optional Budget expense through `createTransaction`) moves the due date on, with Undo; Snooze a week / a month; Skip. Views: Overdue / Due soon (with Documents expiries and Budget payments read-only through their own actions) / Later, by category, 12-month timeline; Czech starter templates added only on tap (including the tax return and the request for the employer's annual settlement, which the tax module reuses). osbot cards at 10:00 owner time on entering the remind window and on the due day (late once within a week), ✓ Done / ⏰ Snooze / ↩ Undo; lines in the brief and the weekly review; Today tile and badge. Date math in Europe/Prague (`lib/schedule.ts`, `lib/dates.ts`). Not demoable, not public, not in inline mode or the sitemap | 7 |
| **loans** | private only | Lent & borrowed: things or money (amount + currency) lent to or borrowed from someone, who linked to a People person (plain FK, `on delete set null`; RLS checks the person and the photo are the owner's) or kept as a name; the day it changed hands, an agreed return day or remind after N days (default 14), note, photo (Files → Lent & borrowed); status out / returned / written off with the day. Views Lent out / Borrowed / Returned, overdue first; open money netted per person and currency. Its own module rather than part of People: an entry may name someone who is not in People, and it needs its own list, search, + menu, MCP tools and reminders; People's person page only renders its `PersonLoans` section (passed to `PersonView` as `extra`). "Log in Budget" goes through budget `createTransaction` (tag `loan`), never automatically. osbot: `/lent`, `/borrowed` and the 🤝 Lent / ↩ Borrowed capture targets go through `quickAdd` (`lib/parse.ts`: who first, matched against People; money only with a currency); cards at 10:00 owner time on the reminder day (late once within a week; `osbot_deliveries` kind `loan`), ✓ Returned / ⏰ 1 week / ↩ Undo; a line in the weekly review; badge = overdue. Not demoable, not public, not in inline mode or the sitemap | 7 |
| **parcels** | private only | incoming parcels: tracking number (normalised; carrier detected where the shape is reliable: `Z` + 10 digits Packeta, S10 / `XX0000000000X` Česká pošta, `JJD…` DHL, 14 digits DPD as a guess), label, status (pending, in transit, out for delivery, ready for pickup, delivered, exception, returned), carrier events, pickup point and deadline, the carrier's tracking link. Status sources behind a small provider interface (`lib/providers`): Česká pošta's public B2C service (no key), the Packeta API (`PACKETA_API_PASSWORD`), DHL's Unified Tracking API (`DHL_API_KEY`); PPL, DPD, GLS and others manual (Arrived / Picked up). Background check from osbot's once-a-minute `POST parcels/refresh`: per-parcel `next_check_at` (30 min while active, then 1 h / 3 h, failure back-off, DHL ≥ 1 h), stops when delivered or after 30 days; network calls outside transactions, 8 s timeout, at most one per carrier and five a round. Status-change cards once per parcel and status (`osbot_deliveries` kind `parcel`, key `<id>:<status>`; the first status and the owner's own are pre-recorded, so never announced), ✓ Picked up archives; `/parcels`, `/parcel` and the 📦 Parcel capture target (offered only when the message matches `TRACKING_HINT`). Today tile (hidden when empty) and a badge for parcels to pick up. Carrier calls only for the owner (`hasModule`). Not demoable, not public, not in inline mode, the sitemap or IndexNow | 7 |
| **warranties** | private only | purchases under warranty: name, shop, purchase date, price + currency, warranty length (24 months by default, presets 12 / 24 / 36 / 60, custom months or an end date), serial number, notes; receipt / invoice / warranty card / manual linked from Files (uploads through Files' own prepare / confirm into Files → Warranties); the Budget expense it was paid with (picked through Budget's `listTransactions`, read with `getTransaction`; Budget unchanged). Status under warranty / ending soon (≤ 30 days) / expired / claimed (a claim log: date, issue, outcome open / repaired / replaced / refunded / rejected). Views Active (by end date) and Expired, "Where's the receipt?" search. osbot cards at 10:00 owner time 30 and 7 days before the end (late once within a week; none while claimed), `/warranty <name>`; the expense bot's 🛡 Add warranty after a receipt (`POST /api/internal/budget-bot/warranty`: prefilled, linked, the photo kept in Files). Badge: ending soon. Not demoable, not public, not in inline mode or the sitemap | 7 |
| **prices** | private only | price watch (`prices_watches`, history in `prices_points`, money in minor units): the price, currency, availability, name and picture come from the product page's **structured data only** (`lib/parse.ts`: JSON-LD `Product` / `ProductGroup` / `Offer` / `AggregateOffer`, then `product:price:amount` meta tags, then microdata), fetched with the Links module's safe fetch (`fetchDocument`: SSRF guard on every redirect, 8 s, 3 MB) under an honest User-Agent (`AnwarOSPriceWatch/1.0 (+site)`), after the shop's robots.txt (`lib/robots.ts`, RFC 9309, cached 24 h). No scheduler of its own: osbot calls `POST prices/check` every 10 min and the app checks at most 4 due pages, one per shop, within 30 s; a page is checked every 6–12 h with jitter, a page without a price every 24–36 h, one that blocks (401/403/429/451) or that robots.txt disallows every 72–96 h, never with any way around it; such watches show "Price unavailable — check manually" with the link. A history point on each change (else once a day), kept 2 years; alerts per watch (any drop / at or below a target / back in stock) are stored on the watch as the point that caused them and sent by osbot once (`osbot_deliveries` kind `price`, key `<watch id>:<point id>`), with ↗ Open and ⏸ Stop watching. People: a gift idea with a link has a Watch price toggle (`watchGift` / `unwatchGift` / `giftWatches` through `runModuleAction`; `gift_id` cascades, RLS refuses another owner's gift) and its price follows the watch through People's `updateGift`. Capture target `price` (🏷 Watch price, `/watch <link> [target]`). At most 50 active watches. Not demoable, not public, not in inline mode, the sitemap or IndexNow | 7 |
| **now** | public page + settings | `/now` from goals (per-goal opt-in), books & films in progress (per-item opt-out), projects, writing and a habits aggregate; `/app/now` for the intro, place and section switches | 6 |
| **weather** | private (owner only) | Open-Meteo (no key), fetched and cached on the server (`"use cache"`, 15 min, 4 s timeout; the browser never calls it): now, high/low, "Rain from 15:00, take an umbrella" and the next days on a Today tile and `/app/weather`, plus one line in osbot's morning brief. Place from a city search (Open-Meteo geocoding), `weather_settings`, Prague by default. osbot's rain and air alerts (`osbot.ts`, pure logic in `lib/alerts.ts` and `lib/alert-settings.ts`): the 15-minute forecast (`minutely_15`, native in Central Europe) and the Air Quality API's European AQI, cached for under one poll (5 min); a slot is wet from 0.2 mm (or 0.2 cm snow, or a thunderstorm code), an episode starts within 45 min after ≥ 2 dry hours and runs on across gaps under 2 h; poor air = AQI ≥ 60 within 2 h. Only in the owner's alert windows (`weather_alert_settings`, its own table so resetting the place keeps it: weekdays 07:00–09:30 and 16:00–20:00 by default, none at weekends, plus the hour before a calendar event with a location through calendar `range`), never 22:00–07:00 or on the muted day. osbot polls `weather/alerts/due` every 10 min; `osbot_deliveries` kinds `rain` (key = episode start; any start within 2 h counts as sent, so a moving forecast doesn't repeat it) and `air` (key = the day). Settings on the Weather page, owner only. `OPEN_METEO_URL` (an origin, unset in production) redirects all three APIs; `pnpm e2e` points it at a dead port so the browser tests never call Open-Meteo | 7 |
| **transport** | private only | Prague departures (PID) from Golemio (`GOLEMIO_API_KEY`, web only; without it the page says so and the Today tile hides). Saved stops (`transport_stops`, owner RLS, up to 12): GTFS platform ids of one stop name, optional lines filter, label and a Today time window (minutes of the day, may wrap past midnight). `client.ts` fetches `/v2/pid/departureboards` (25 s fresh, last good board up to 3 min if Golemio fails, 4 s timeout, shared in-flight) and the whole `/v2/gtfs/stops` list once a day for name search (diacritics-insensitive, `lib/stops.ts`); minutes are computed from timestamps on each tick. `/app/transport` (boards, add/edit/move/remove with Undo), a Today tile polling every 30 s while visible, osbot `GET transport` for `/bus` and one line in the morning brief (the first stop in its window). `GOLEMIO_FIXTURE=1` serves made-up data outside production. Not demoable, not public, not in inline mode, the sitemap or IndexNow | 7 |
| **links** | private, opt-in public | bookmarks with tags; title/description/favicon fetched on save; public ones feed `/links` | 3 |
| **feedback** | public forms + private inbox | anonymous complaints/suggestions, optional contact; statuses, reply notes, Telegram alert. Contact form (`/contact`): named job offers and projects, new / replied / archived, Reply by email, Telegram alert with Replied / Archive | 3 |
| **tools** | public + saved results | basic calculator, statistics, Czech net salary 2026 (HPP/DPP/DPČ), ČNB currency converter (cached daily fixing + monthly list), password/passphrase generator (EFF wordlist, zxcvbn-ts), cron explainer (cronstrue, cron-parser), ČSN ISO 690 / APA citations, PDF merge/split/rotate (pdf-lib, pdfjs-dist), image converter (jSquash), vacation planner (Czech holidays), text from photo (tesseract.js, eng/ces/rus/kaz data self-hosted in public/ocr), Czech ID checker (IČO/DIČ, rodné číslo, account ⇄ IBAN; ARES lookup from the browser on a click), UUID & hash (hash-wasm in a worker), SQL formatter, color contrast (culori), SVG optimizer (svgo in a worker), unit converter, background remover (transformers.js + MODNet, Apache-2.0; model and ONNX Runtime self-hosted in public/bg-model by scripts/bg-model-assets.mjs, run in a worker). WASM runs only in same-origin module workers: pages have no 'wasm-unsafe-eval'. Network calls only on a click: doi.org/Crossref/DataCite (citations), ares.gov.cz (Czech IDs), allowed in connect-src. Owner-only: tips split (`/app/tools/tips`, `private` in the catalog, left out of `/tools`, the sitemap and the manifest). Files and inputs stay in the browser; pure logic in `lib/` with unit tests | 3 |
| **files** | private | knowledge base: uploads to object storage, folders + tags, markdown documents, previews, full-text search, and search by contents: text read from PDFs, scans and photos in the background (below) | 4 |
| **calendar** | private | events with recurrence and reminders, important dates; private ICS feed; Google Calendar import later | 4 |
| **bots** | private | registry of Telegram bots; per-bot stats from each bot's schema (users, messages, domain data such as expenses) | 5 |
| **ops** | private | control panel for every managed service (§8) | 5 |
| **analytics** | private | cookie-free page views of the public site: per day, top pages, referrers, devices; Today widget | 3 |
| **budget** | private | accounts, transactions, goals, capital-growth plan (from v1) | 6 |

### Tax year rules (checked 2026-12-22)

The tax module is a checklist, not a calculator: it shows the year's rules as
notes and never files anything. Rules for tax year 2026 (filed in 2027), each
in `src/modules/tax/lib/rules.ts` with its source:

- Credits and allowances: basic credit 30,840; spouse 24,840 (49,680 with ZTP/P;
  a child under 3 in the household, spouse's income ≤ 68,000); disability
  2,520 / 5,040 / ZTP/P 16,140; child benefit 15,204 / 22,320 / 27,840.
  Source: the 2026 return instructions,
  https://adisspr.mfcr.cz/dpr/adis/idpr_pub/dpf/dp7/doc/pokyny_dap_2026.pdf,
  and the income tax act, https://www.zakonyprolidi.cz/cs/1992-586.
- Donations: over 2 % of the base or at least 1,000, up to 30 % for 2026
  (zákon 24/2025); blood donation 3,000.
  https://financnisprava.gov.cz/cs/financni-sprava/novinky/novinky-2025/dary-a-dane-zvyseny-odpocet-prodlouzen
- Housing loan interest up to 150,000 (300,000 for contracts before 2021);
  pension savings, life insurance, DIP and long-term care insurance up to
  48,000 together, pension savings only above 1,700 a month.
- Who must file (§ 38g): other income over 20,000 next to employment; two
  employers at the same time, both taking advances; no prohlášení and income
  over 50,000; income from abroad.
- Marked **check** in the app: tips (taxable in 2026, exempt only from 2027
  under zákon 180/2026, https://www.zakonyprolidi.cz/cs/2026-180); foreign
  income and the § 38f method; the 48,000 cap is shown as a warning only
  when Budget's currency is CZK.
- Left out because they are abolished from 2024 (and return only from 2027):
  the student credit, školkovné, union fees and exam fees.
- Deadlines (`lib/deadlines.ts`): settlement request 15 February, paper
  1 April, electronic 1 May, advisor 1 July of the next year (§ 38ch ZDP,
  § 136 DŘ); a deadline on a weekend or public holiday moves to the next
  working day (§ 33(4) DŘ, https://www.zakonyprolidi.cz/cs/2009-280). For
  2026: 15 Feb, 1 Apr, 3 May (1 May 2027 is a Saturday and a holiday) and
  1 Jul 2027. Tests check the dates Finanční správa published for 2023–2025.

For another year the page shows a note that the rules were checked for 2026.

Each row is one folder, one manifest line, one migration set. Modules that have a
public side expose public routes from `src/app/(public)/…` as thin re-exports, the
same way private routes do today.

---

## 8. Control panel (ops) and bots

### ops-agent

A small internal HTTP service (one container, ~150 lines of Go or Node) that is
the **only** process with `/var/run/docker.sock`. It is not reachable from the
internet; only `web` can call it, signing each request with an HMAC secret.

| Endpoint | Does |
|---|---|
| `GET /services` | containers labelled `os.managed=true`: state, health, uptime, image tag, restart count |
| `GET /services/:name/logs?tail=200` | last log lines (stdout/stderr) |
| `GET /host` | the server's vitals: disk, memory, load, uptime, kernel, pending reboot, Docker disk usage, last backup, edge domains (read-only mounts) |
| `POST /services/:name/{start,stop,restart}` | lifecycle |
| `POST /services/:name/deploy` `{ tag }` | `docker compose pull` + recreate that one service, waits for healthcheck, rolls back to the previous tag on failure |

Only labelled services can be touched; `db`, the edge `caddy`, `ops-agent` itself and
`web` are excluded from stop and deploy from the UI. Every call is written to
`ops_events` (who, what, when, result) and shown in the panel.

### Panel (in `/app/ops`)

- Service cards: status dot, uptime, last deploy, CPU/RAM.
- Log viewer with follow mode.
- Restart in one tap, start with Undo, stop asks first (then Undo); deploy with Undo to the previous tag.
- Deploy: picks from the latest image tags in GHCR (commit message shown).
- Projects link to their services, so "Planuj Směny" shows its deploy state.
- Server section: host vitals from `GET /host`, certificate expiry per edge
  domain (web dials 443 with SNI; the agent has no route out), a problems line
  and the Telegram alert settings (kinds on/off, mute), plus the last restore
  drill. External uptime checks run in GitHub Actions (`uptime.yml`), since the
  server can't report its own outage.
- Errors: a self-hosted error log (`ops_errors`): server errors of the app
  (`onRequestError`) and the bots, scrubbed, grouped by fingerprint, with
  Resolve; written only through `app.record_error()` (rate and row caps,
  90-day retention); osbot announces new and returning ones (DEPLOY.md §19).

### Bots

- Each bot gets its own repo or `bots/<name>/` folder with a Dockerfile, its own
  Postgres schema and login role, and a `heartbeat` row it updates every minute
  (the panel's "alive" signal for polling bots).
- `py-telegram` (expense bot) was migrated from SQLite to its `bot_expenses` schema
  and containerized in phase 5. It is now a front-end for **Budget**: like osbot it
  has no database access while running and calls `/api/internal/budget-bot/*`
  (`src/modules/budget/bot-api/`, its own secret `BOT_EXPENSES_API_SECRET` and
  `x-budget-bot-*` headers, the shared factory in `src/core/internal-api.ts`), so
  every expense is a Budget transaction. Its old rows were copied into Budget once
  (`budget_transactions.import_key` = `bot-expenses:<id>`), and migration 0053 dropped
  the `bot_expenses` schema and role.
- **osbot** (`bots/osbot/`): Anwar's own bot for the platform. Quick capture
  (forward a message → Inbox by default, or task / note / link / idea), `/today`,
  the morning brief (default 08:00, Settings → Telegram, `osbot_settings`; with a weather line) and the
  evening journal question, each skipped when more than 3 hours late,
  calendar reminders, feedback and contact-form alerts and server alerts (every 5 min, state in
  `ops_alert_state`, rules shared with Ops → Server; DEPLOY.md §19). Unlike the other
  bots it has **no database role**: it calls the web app's internal API
  (`/api/internal/osbot/*`, `src/modules/osbot/`), HMAC-signed with
  `OSBOT_API_SECRET` (timestamp + nonce + method + path + body, 60 s window,
  replay cache), over the internal network only (Caddy returns 404 for it). The
  handlers act as the site owner through `actAs()`, so module actions,
  `runModuleAction()` and RLS work exactly as for a signed-in owner. Only
  `OSBOT_OWNER_CHAT_ID` is served. Its heartbeat goes through the same API
  (`osbot_heartbeats`, shown in Settings → Telegram); while it is fresh, web
  leaves feedback and contact alerts to the bot, otherwise web notifies directly.
- Stats views of a bot's own schema (`<schema>.stats_daily`, …) are granted to
  `os_app` read-only; osbot and the expense bot report a heartbeat through their
  API instead (Bots stats sources `osbot`, `budget-bot`).

### Planuj Směny

Stays a separate product on its own Supabase project. In ops it appears as an
external service (health URL + Vercel or server deploy state); on Today it gets the
"next shift" widget through its read-only RPC (v1 plan, unchanged).

---

## 9. Long-term

- **AI assistant** ✅ (`src/modules/assistant`, `/app/assistant`): Claude chat over the
  module actions as tools (zod → JSON Schema; reads run as the viewer, writes wait for a
  confirm card), conversations in Postgres, token log + monthly line in Settings. Receipt
  photos → Budget (quick add and the expense bot) use the same server-side Claude client
  (`src/lib/claude.ts`). Next: `search_documents` embeddings.
- **MCP server** at `/api/mcp` exposing module actions as tools (read actions
  always, write actions with a write-scoped token; never ops/bots). Auth is a
  personal API token (Settings → API tokens, stored as SHA-256, Bearer
  `aos_…`, acting as its owner through RLS); OAuth later. The same tokens drive
  the iPhone Shortcuts API (`/api/v1/today`, `capture`, `expense`). See
  [API.md](API.md) and [SHORTCUTS.md](SHORTCUTS.md).
- **PWA**: installable (`src/app/manifest.ts`, icons from `pnpm icons`, a small
  hand-written `public/sw.js`), share target → `/app/capture` (Inbox by default,
  or Note / Link / Idea). Still to do: push for reminders.
- **Offline mode**: the worker saves the key app pages (Today, Inbox, Tasks,
  Notes, new note, Budget, Capture) as they load and serves that copy, with an
  "Offline · showing saved copy from 14:02" banner, when the network fails;
  other pages get `/offline.html`. Saved pages are dropped on sign-out. Inbox
  capture, quick task, new note and quick expense work offline: they wait in an
  IndexedDB outbox (`src/lib/offline`) under an id made on the device and are
  sent oldest first to `POST /api/sync/<kind>` (`src/core/offline-sync.ts`; a
  route, not Server Actions, whose ids change per deploy) on app open, `online`,
  foregrounding, a back-off timer and Background Sync where it exists (not iOS).
  The id becomes the row's id, and the module actions return the existing row
  when they see it again, so a retry never duplicates. One syncer at a time
  (Web Locks); same-origin JSON only; relative dates count from the capture day.
- **Public sign-up** for tools/products, using the multi-user schema already in place.

---

## 10. Roadmap

| Phase | Scope | Done when |
|---|---|---|
| **0 Foundation** ✅ | Next.js shell, module system, Notes, design system (on Supabase, local) | done 2026-11-03 |
| **1 Own data layer** | Docker Compose (Postgres + MinIO) for dev; Drizzle schema + SQL migrations with RLS via `app.user_id`; Better Auth (password + TOTP); port Notes actions and the 12 RLS tests; remove Supabase | app behaves exactly as now with no Supabase dependency; RLS suite green in CI |
| **2 Server live** | Order the Hetzner VPS; `infra/bootstrap.sh`; DNS; Caddy + HTTPS; `compose.prod.yml`; CI build → GHCR → deploy; backups + first restore test | `https://anwar.<tld>/app` works with 2FA; a backup has been restored |
| **3 Public face** | cv, projects, ideas, links, feedback (+ osbot alerts), tools; real landing page | a stranger can read the CV, try a calculator and leave feedback that reaches Telegram |
| **4 Knowledge** | files (object storage), calendar + ICS, unified `search_documents` | Anwar keeps documents and dates here instead of elsewhere |
| **5 Control panel** | ops-agent, bots containerized and on Postgres, status/logs/actions/deploy, bot stats | a bot can be redeployed from the phone |
| **6 Budget + demo** | budget module, anonymous demo sessions | visitors can try Budget on mock data |
| **7 AI, MCP, PWA** | §9 | Claude can query and add entries via MCP |

---

## 11. Open decisions

1. **Domain.** Which name (`anwar.<tld>`)? Needed in phase 2.
2. **File storage.** Hetzner Object Storage (separate from the server, survives a
   rebuild; small monthly cost) vs a volume on the server (free, but backups must
   include it). Recommendation: Object Storage.
3. **Spam protection for `/feedback`.** Self-hosted proof-of-work (ALTCHA) + rate
   limits fits "own host"; Cloudflare Turnstile is stronger but third-party.
   Recommendation: ALTCHA + per-IP limits.
4. **Previews.** Without Vercel there are no per-PR previews. Option: a second
   compose project on the same server at `staging.` deployed from a branch.
5. **Server.** Location (Falkenstein/Nuremberg/Helsinki) and ARM vs x86; ARM is
   cheaper per GB, but all images (incl. bots) must build for `arm64`.
