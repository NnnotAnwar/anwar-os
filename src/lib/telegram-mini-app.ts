/**
 * The Telegram Mini Apps (/tg/budget for the expense bot; /tg/today, /tg/inbox,
 * /tg/note, /tg/trip, /tg/maintenance and /tg/people for osbot):
 * where a sign-in lands, and which pages Telegram may show in a frame. Pure,
 * shared by the proxy, the sign-in endpoint and the pages; unit-tested in
 * src/lib/telegram-mini-app.test.ts.
 */

/** Every Mini App page lives under this path; nothing else may be framed. */
export const MINI_APP_PREFIX = "/tg"

/**
 * Telegram Web (web.telegram.org/k and /a) shows a Mini App in an iframe, so
 * these pages allow it as a frame ancestor. The phone and desktop apps open a
 * native webview (top level), which needs nothing.
 */
export const TELEGRAM_FRAME_ANCESTORS = ["https://web.telegram.org"]

/** Telegram's Mini App script: Telegram.WebApp (initData, theme, buttons). */
export const TELEGRAM_SCRIPT_SRC = "https://telegram.org/js/telegram-web-app.js"
export const TELEGRAM_SCRIPT_ORIGIN = "https://telegram.org"

export function isMiniAppPath(pathname: string): boolean {
  return pathname === MINI_APP_PREFIX || pathname.startsWith(`${MINI_APP_PREFIX}/`)
}

/**
 * `startapp` values (t.me/<bot>?startapp=… or the Mini App URL's own
 * ?startapp=…) and the page each one opens. Bot buttons use these.
 */
export const START_TARGETS = {
  budget: "/tg/budget",
  "budget-month": "/tg/budget/month",
  "budget-recent": "/tg/budget/recent",
  today: "/tg/today",
  tasks: "/tg/today",
  calendar: "/tg/today/calendar",
  habits: "/tg/today/habits",
  goals: "/tg/today/goals",
  inbox: "/tg/inbox",
  note: "/tg/note",
  trip: "/tg/trip",
  maintenance: "/tg/maintenance",
  people: "/tg/people",
} as const satisfies Record<string, string>

export type StartParam = keyof typeof START_TARGETS

/** Where each bot's Mini App opens when the link names nothing. */
const BOT_HOME: Record<string, string> = { expenses: START_TARGETS.budget, osbot: START_TARGETS.today }

/**
 * A Mini App page, or null: only /tg/budget…, /tg/today…, /tg/inbox, /tg/note,
 * /tg/trip, /tg/maintenance and /tg/people (no open redirects).
 */
export function safeMiniAppNext(next: string | null | undefined): string | null {
  if (!next) return null
  return /^\/tg\/(budget|today|inbox|note|trip|maintenance|people)(\/[\w\-/]*)?$/.test(next) && !next.includes("//") ? next : null
}

export function startTarget(param: string | null | undefined): string | null {
  if (!param) return null
  return Object.hasOwn(START_TARGETS, param) ? START_TARGETS[param as StartParam] : null
}

/**
 * Where to go after signing in: an explicit `next` page first, then the
 * `startapp` value (the signed start_param, else the URL's), then the bot's
 * home, then Today.
 */
export function miniAppLanding({
  next,
  startParam,
  bot,
}: {
  next?: string | null
  startParam?: string | null
  bot?: string | null
}): string {
  return safeMiniAppNext(next) ?? startTarget(startParam) ?? (bot ? BOT_HOME[bot] : undefined) ?? START_TARGETS.today
}
