import "server-only"
import { cacheLife } from "next/cache"
import { requireViewer } from "@/core/auth"
import { calendarDate } from "@/lib/time"
import { daysBefore, parseExport, SHIFTELLA_ZONE, summarize, type ShiftellaSpan, type ShiftellaSummary } from "./lib/shiftella"

// Shiftella's app opens, pulled from its `usage-export` Supabase function with
// a bearer token both sides share. Only aggregates come over: no device id, no
// IP. Fetched on the server and cached for everyone for 15 minutes, so the page
// costs Shiftella one request a quarter-hour; the token never reaches a browser.
// Unset SHIFTELLA_USAGE_URL or token (dev) = "not connected", never a crash.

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

async function cachedRows(from: string, to: string) {
  "use cache"
  cacheLife({ stale: 300, revalidate: 900, expire: 6 * 3600 })
  const cfg = config()
  if (!cfg) throw new Error("not configured")
  const url = new URL(cfg.url)
  url.searchParams.set("from", from)
  url.searchParams.set("to", to)
  const res = await fetch(url, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${cfg.token}`, accept: "application/json" },
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`Shiftella answered ${res.status}`)
  // Thrown errors aren't cached: the next request tries again.
  return parseExport(await res.json())
}

/** The owner's view of Shiftella usage for the last `span` days (Prague days). */
export async function shiftellaUsage(span: ShiftellaSpan): Promise<ShiftellaUsage> {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") throw new Error("Only the owner can see Shiftella usage.")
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
