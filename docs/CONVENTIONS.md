# Conventions

How code in anwar.os is written. Read with [ARCHITECTURE.md](ARCHITECTURE.md).

## Stack facts

- Next.js 16 with **Cache Components**: request data (`cookies()`, `headers()`,
  `searchParams`, `params`, `Date.now()`) must render inside `<Suspense>` or the
  build fails. Read `node_modules/next/dist/docs/` before writing routes.
- Postgres 17 via Drizzle + postgres.js. The app connects as `os_app` (no
  superuser, no BYPASSRLS). Every query on a module table runs through
  `asViewer()` (`src/core/auth.ts`) or `asPublic()` (`src/db/index.ts`).
- Better Auth (email + password, TOTP). DAL: `getViewer()` / `requireViewer()`.
- UI copy is English (sentence case, verbs on buttons). The owner speaks Russian.

## Modules

A module is `src/modules/<id>/` with a `manifest.ts` registered in
`src/modules/_registry.ts` (order = priority). The manifest declares:

| field | used by |
|---|---|
| `nav` | sidebar ("My services" if starred), ⌘K "Go to" |
| `tagline`, `description`, `icon` | the service card on /app/services and Today |
| `create` | header "New" menu, ⌘K, the card's sheet |
| `shortcuts` | options inside the card's sheet (private `/app/…` or public `/…`) |
| `badge` | lazy count on the card ("3 new") |
| `widgets` | Today tiles (lazy async Server Components); the owner orders and hides them (see below) |
| `search` | ⌘K global search |
| `actions` | typed operations (zod) — also future AI / MCP tools |

Routes are thin re-export files under `src/app/(private)/app/<id>/` and
`src/app/(public)/<path>/`.

**Today widgets.** A widget's identity is `<module id>:<widget id>`; keep both
ids stable (renaming one resets that widget's place). Today renders every
widget the viewer's role can see (`src/core/today-widgets.ts`) in the owner's
saved order (Edit Today, `core_preferences.today_order` / `today_hidden`):
saved ones first, then any new widget at the end in registry order, unknown ids
ignored (`src/core/today-layout.ts`). Hidden widgets aren't loaded. Nothing to
register beyond the manifest; a widget's title is what the editor lists.

**Theme.** `useTheme()` from `@/components/theme/theme-provider` (not
next-themes): light, dark, system or scheduled (fixed hours, or sunset to
sunrise at an approximate place). Saved in `core_preferences` and mirrored into
the `aos-theme` cookie; the root layout renders a fixed choice into `<html>`
and runs a nonce'd pre-paint script (`src/lib/theme.ts`) for the rest. Style
dark mode with the `dark:` variant only; never read the theme to branch markup
on the server.

## Database

- Tables: `src/db/schema/<module>.ts`, exported from `src/db/schema/index.ts`.
  Columns: `id uuid`, `owner_id text not null default app.current_user_id()` →
  `auth.user` on delete cascade, `created_at`, `updated_at` + trigger
  `app.set_updated_at()`. Money is integer minor units + ISO currency.
- RLS on every table; policies `to os_app` using `app.current_user_id()`;
  public rows also require `owner_id = app.site_owner_id()`; explicit grants.
- **Parallel branches:** never commit files under `db/migrations/` (the drizzle
  journal conflicts). Put hand-written SQL (RLS, triggers, grants, functions) in
  `db/modules/<module>.sql`, statements split by `--> statement-breakpoint`. The
  integrator generates the table migration and appends the SQL in order.
- RLS tests: `db/tests/<module>.test.ts` (see `db/tests/rls.test.ts`).

## Design: Planuj Glass

Shared with Planuj Směny. Tokens in `src/app/globals.css`.

- Surfaces: cards `glass rounded-xl p-4`; hero cards add
  `[--glass-shadow:var(--shadow-glass-lg)]`; menus/dialogs `glass glass-menu`;
  fields use `bg-field border-field-border` (shadcn Input/Textarea already do).
- One accent: `bg-primary` buttons, `text-text-accent` for eyebrows/links,
  scale `accent-50…950`. Status colours only for states.
- Type: `text-greeting` (page titles), `text-card-title`, `text-heading`,
  `text-body`, `text-body-strong`, `text-meta` (13px secondary line),
  `text-caption`, `text-eyebrow` / `text-micro` (uppercase), `text-metric`.
  Numbers `tabular-nums`. Satoshi (`font-display`) only for titles.
- Radii: cards `rounded-xl`, buttons/fields `rounded-lg`. Never bigger.
- Icons: `@/components/icons` only (Phosphor bold). Add new ones with
  `bold(P.Name)`; never import lucide-react.
- Frequent actions act in one tap with an Undo toast (sonner); confirm dialogs
  only for rare, heavy, irreversible actions.
- `cn()` from `@/lib/utils` (it knows the type styles). Check 375 px (no
  horizontal scroll, 44 px touch targets) and dark mode.

## Motion and interaction

One vocabulary, in `src/components/motion` + "Motion" in `globals.css`. Reach for
these before writing a keyframe or a duration:

- **Tokens**: `--duration-quick/exit/enter/move/sheet/draw` and
  `--ease-out/in/in-out/sheet/spring` (`duration-(--duration-enter)`,
  `ease-(--ease-out)`). A bare `transition` already uses them. Exits are shorter
  than entrances. Animate `transform` and `opacity` only.
- **Overlays** (dialogs, sheets, menus, popovers) are CSS *transitions* between
  Base UI's `data-starting-style` and `data-ending-style`, so an overlay can turn
  round half-way: `motion-dialog`, `motion-backdrop`, `motion-popup`, `motion-rise`, `sheet`. The
  shared `ui/*` components have them. A closing dialog keeps showing what it last
  showed, so `open={item !== null}` with `{item && …}` inside is fine. A sheet
  opened by the address leaves first, then navigates (`<Sheet onClosed>`).
- **Lists**: add `motion-list` to the `<ul>`. Rows then arrive in a short cascade,
  and glide, enter and leave when the list changes (`ListMotion`, mounted once in
  the root layout). Give rows stable keys. A drag that commits calls
  `settleRows(list)` just before, so the row settles from under the finger.
- **One block** that appears (a banner, a widget, an empty state): `arrive`.
- **Shown/hidden in place**: `<Presence>`; **expand/collapse**: `<Collapse>`.
- **Round ticks**: `<RoundCheck>`; a count that changes: `<Swap>`. They move only
  when the value changes on screen, never on load.
- **Key figures** (`text-metric`): `<Rolling value={money(…)} />` rolls the digits
  that changed. The text is in the page once; it wraps like plain text, so don't
  cut it with `truncate`.
- **Refused fields**: `aria-invalid` is enough. `FieldShake` (root layout) shakes
  the field once per try, never while typing.
- **Placeholders**: `<Skeleton>` (a slow sheen). No hand-made `animate-pulse`.
- **Chosen option**: `segment-active` inside `.segmented`, or inside any positioned
  box marked `glide`: the chip slides to it.
- **Meters**: `<Fill percent>`. **Charts**: `chart-bar`, `chart-row`, `chart-line`,
  `chart-wipe`.

Pages:

- Wrap each page's content in `<Page>` (in `page.tsx`, not layouts).
- Links into detail: `transitionTypes={NAV_FORWARD}`; back links:
  `transitionTypes={NAV_BACK}`; sibling sections: `NAV_TAB` (the sidebar and tab
  bar already do this).
- Streamed content: `<Reveal>` around the content, `<SkeletonExit>` around its
  skeleton. Shared elements across screens: `<Morph name="project-123">` on both.
- Pressable cards/tiles: add `press` (buttons included: it replaces their own). A starred item: `animate-pop`, only when it was just starred.
- Bottom sheets on phones: `<Sheet>`, or `DialogContent` (a sheet by default). It
  has the grab handle and follows the finger.
- No bounces on layout, no parallax. `prefers-reduced-motion` turns movement off
  everywhere (CSS globally, `ListMotion` itself).
- Keyboard: app-wide `g` + letter and `?` live in the shell
  (`keyboard-shortcuts.tsx`); module keys only on their own pages, never when the
  focus is in a field, and listed in the page (a small "Shortcuts" hint).
- Guidance: highlight the one next step (see `GetStarted`), empty states with one
  primary action, hints in `text-caption`. The user should never wonder where to tap.

## Working in parallel (agents)

- Branch from `main` in your own worktree; commit there; never push or merge.
- Shared files: one line per module in `_registry.ts` and `schema/index.ts`,
  append-only in `icons.tsx`. Anything else shared: describe it in your report.
- Local services: your own Postgres container on your own port
  (`-v "$PWD/db/init:/docker-entrypoint-initdb.d:ro" postgres:17-alpine`), your
  own dev server port, and `BETTER_AUTH_URL=http://127.0.0.1:<port>` (serve on
  127.0.0.1) so auth cookies don't collide with other sessions on localhost.
  Passkeys refuse IP addresses: to test them use
  `BETTER_AUTH_URL=http://<name>.localhost:<port>` (still served on 127.0.0.1;
  cookies stay separate) and open that URL.
- Browser pane: open your own tab; never navigate a tab you didn't open.
- Before reporting: rebase on `main`; `pnpm lint`, `pnpm typecheck`,
  `pnpm test`, `pnpm test:db`, `pnpm build` pass.
- Dependencies: pin exact versions published at least two weeks ago.
