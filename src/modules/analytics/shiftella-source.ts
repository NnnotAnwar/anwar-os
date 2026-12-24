import "server-only"
import { cacheLife } from "next/cache"
import { requireViewer } from "@/core/auth"
import { calendarDate } from "@/lib/time"
import { daysBefore, parseExport, SHIFTELLA_ZONE, summarize, type ShiftellaSpan, type ShiftellaSummary } from "./lib/shiftella"
import { HEALTH_DAYS, type ShiftellaHealth } from "./lib/shiftella-health"
import { parseHealth } from "./lib/shiftella-health-parse"

// Shiftella's app opens, pulled from its `usage-export` Supabase function with
// a bearer token both sides share. Only aggregates come over: no device id, no
// IP. Fetched on the server and cached for everyone for 15 minutes, so the page
// costs Shiftella one request a quarter-hour; the token never reaches a browser.
// Unset SHIFTELLA_USAGE_URL or token (dev) = "not connected", never a crash.
//
// The same function with ?view=health answers with Shiftella's uptime, anonymous
// app errors, scheduled jobs and security self-check (shiftellaHealth below).

const TIMEOUT_MS = 6000
/** The longest period on the page; one cached fetch serves every span. */
const MAX_SPAN = 90

export type ShiftellaUsage =
  | { status: "ok"; summary: ShiftellaSummary; today: string }
  | { status: "not_configured" }
  | { status: "unavailable" }

function config() {
  const url = process.env.SHIFTELLA_USAGE_URL?.trim()
  const token = process.env.SHIFTELLA_USAGE_TOKEN?.trim()
  return url && token ? { url, token } : null
}

async function fetchExport(params: Record<string, string>): Promise<unknown> {
  const cfg = config()
  if (!cfg) throw new Error("not configured")
  const url = new URL(cfg.url)
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value)
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${cfg.token}`, accept: "application/json" },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Shiftella answered ${res.status}`)
  // Thrown errors aren't cached: the next request tries again.
  return res.json()
}

async function cachedRows(from: string, to: string) {
  "use cache"
  cacheLife({ stale: 300, revalidate: 900, expire: 6 * 3600 })
  return parseExport(await fetchExport({ from, to }))
}

/** Kept a minute: the page judges how old the last check is, and the cache mustn't age it. */
async function cachedHealth() {
  "use cache"
  cacheLife({ stale: 30, revalidate: 60, expire: 120 })
  return parseHealth(await fetchExport({ view: "health", days: String(HEALTH_DAYS) }))
}

async function requireOwner() {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") throw new Error("Only the owner can see Shiftella's numbers.")
}

/** The owner's view of Shiftella usage for the last `span` days (Prague days). */
export async function shiftellaUsage(span: ShiftellaSpan): Promise<ShiftellaUsage> {
  await requireOwner()
  if (!config()) return { status: "not_configured" }

  const { year, month, day } = calendarDate(new Date(), SHIFTELLA_ZONE)
  const today = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
  try {
    const rows = await cachedRows(daysBefore(today, MAX_SPAN - 1), today)
    return { status: "ok", summary: summarize(rows, today, span), today }
  } catch (error) {
    console.warn("analytics: Shiftella usage unavailable:", error instanceof Error ? error.message : error)
    return { status: "unavailable" }
  }
}

/** `now` is this moment, not when the answer was cached: how fresh the checks are is judged against it. */
export type HealthAnswer = { now: string } & (
  | { status: "ok"; health: ShiftellaHealth }
  /** Shiftella runs a release from before the health view. */
  | { status: "not_available" }
  | { status: "not_configured" }
  | { status: "unavailable" }
)

/** The owner's view of Shiftella's uptime, app errors, jobs and security, the last 30 days. */
export async function shiftellaHealth(): Promise<HealthAnswer> {
  await requireOwner()
  if (!config()) return { status: "not_configured", now: new Date().toISOString() }
  try {
    const health = await cachedHealth()
    const now = new Date().toISOString()
    return health ? { status: "ok", health, now } : { status: "not_available", now }
  } catch (error) {
    // A shape we can't read is a ZodError with the whole path list: the first line is enough.
    console.warn("analytics: Shiftella health unavailable:", error instanceof Error ? error.message.slice(0, 300) : error)
    return { status: "unavailable", now: new Date().toISOString() }
  }
}
