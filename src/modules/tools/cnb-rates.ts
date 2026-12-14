import "server-only"
import { cacheLife } from "next/cache"
import { connection } from "next/server"
import { CNB_DAILY_URL, monthlyUrl, parseCnbFile, type CnbFile } from "@/modules/budget/fx/cnb"
import { buildRates, type FxRates } from "./lib/currency"

// ČNB rates for the public currency converter. Fetched on the server only and
// cached with "use cache", shared by every visitor:
// - the daily fixing (31 currencies), published on working days around 14:30
//   Prague time: refreshed in the background every 30 minutes, so a new fixing
//   shows up within about half an hour; a failed refresh keeps serving the last
//   good file until it expires;
// - the monthly "other currencies" list (~120), declared once a month:
//   refreshed every 6 hours. Optional: without it the converter still works.
// Thrown errors aren't cached, so a failed fetch is retried on the next request.
// Unlike the budget module (src/modules/budget/fx/rates.ts) nothing is stored
// in the database: the converter only ever needs the latest rates.

const TIMEOUT_MS = 5000
const PRAGUE = "Europe/Prague"

async function fetchCnbFile(url: string): Promise<CnbFile> {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "text/plain" } })
  if (!res.ok) throw new Error(`ČNB answered ${res.status}`)
  const file = parseCnbFile(await res.text())
  if (!file) throw new Error("ČNB sent a file without rates")
  return file
}

async function cachedDaily(): Promise<CnbFile> {
  "use cache"
  cacheLife({ stale: 300, revalidate: 1800, expire: 3 * 86400 })
  // No date asked: the latest fixing.
  return fetchCnbFile(CNB_DAILY_URL)
}

/** The month (YYYY-MM) in Prague, and the one before it. */
function pragueMonths(now: Date): [string, string] {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: PRAGUE, year: "numeric", month: "2-digit" }).formatToParts(now)
  const year = Number(parts.find((p) => p.type === "year")!.value)
  const month = Number(parts.find((p) => p.type === "month")!.value)
  const pad = (n: number) => String(n).padStart(2, "0")
  const prev = month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`
  return [`${year}-${pad(month)}`, prev]
}

async function cachedMonthly(): Promise<{ file: CnbFile; validMonth: string }> {
  "use cache"
  cacheLife({ stale: 300, revalidate: 6 * 3600, expire: 7 * 86400 })
  // The list valid this month; early on the 1st, if ČNB hasn't filed it yet,
  // last month's.
  for (const validMonth of pragueMonths(new Date())) {
    try {
      return { file: await fetchCnbFile(monthlyUrl(validMonth)), validMonth }
    } catch {
      // try the month before
    }
  }
  throw new Error("no monthly list")
}

const currencyNames = new Intl.DisplayNames("en", { type: "currency", fallback: "code" })
const nameOf = (code: string) => currencyNames.of(code) ?? code

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * The latest ČNB rates, or null when ČNB can't be reached. Render it inside
 * <Suspense>: on a failure it waits for a request (connection()), so a build
 * or prerender without network leaves the fallback in the static shell instead
 * of baking "unavailable" into it.
 */
export async function loadCnbRates(): Promise<FxRates | null> {
  let daily: CnbFile
  try {
    daily = await cachedDaily()
  } catch (error) {
    await connection()
    console.warn("tools: ČNB daily rates unavailable:", reason(error))
    return null
  }
  const monthly = await cachedMonthly().catch((error: unknown) => {
    console.warn("tools: ČNB monthly rates unavailable:", reason(error))
    return null
  })
  return buildRates(daily, monthly, nameOf)
}
