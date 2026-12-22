// One check of a product page, as a good citizen: an honest User-Agent that
// names the app, robots.txt asked first (cached a day per site), the Links
// module's SSRF-guarded fetch with its timeouts and size limit, and nothing
// else. A page that refuses us (403, 429, a bot wall) or has no structured
// price is reported as such and left alone: no headless browser, no other
// User-Agents, no proxies, no CAPTCHAs. Unit-tested against a local server
// with HTML fixtures (fetch.test.ts); no real network in tests.

import { fetchDocument, MetadataFetchError, type FetchOptions } from "@/modules/links/fetch-metadata"
import { BlockedUrlError, checkUrl } from "@/modules/links/url-guard"
import { extractProduct, type ProductData } from "./lib/parse"
import { isAllowed, parseRobots, ROBOTS_MAX_BYTES, type Robots } from "./lib/robots"
import { outcomeOfStatus, type CheckOutcome } from "./lib/watch"

/** The product token in our User-Agent, and the name robots.txt can address. */
export const BOT_TOKEN = "AnwarOSPriceWatch"

/** "AnwarOSPriceWatch/1.0 (+https://anwar.example; personal price watch, a few requests a day)". */
export function userAgent(site = process.env.BETTER_AUTH_URL ?? "") {
  const origin = site.replace(/\/+$/, "")
  return `${BOT_TOKEN}/1.0 (${origin ? `+${origin}; ` : ""}personal price watch, a few requests a day per product)`
}

const PAGE_TIMEOUT_MS = 8_000
const ROBOTS_TIMEOUT_MS = 4_000
/** Product pages are big (inline scripts, styles); JSON-LD often sits near the end. */
const PAGE_MAX_BYTES = 3_000_000
const ROBOTS_TTL_MS = 24 * 3_600_000
/** A robots.txt that didn't answer: asked again after this, not on every check. */
const ROBOTS_ERROR_TTL_MS = 30 * 60_000
const ROBOTS_CACHE_MAX = 300

type CachedRobots = { robots: Robots | "unreachable"; expires: number }
const robotsCache = new Map<string, CachedRobots>()

/** Tests start from an empty cache. */
export function clearRobotsCache() {
  robotsCache.clear()
}

export type CheckDeps = Pick<FetchOptions, "lookupAll" | "policy"> & { now?: () => number; site?: string }

/** The site's robots.txt, from the cache when fresh. 4xx = no rules; 5xx or no answer = "unreachable". */
async function robotsFor(origin: string, deps: CheckDeps): Promise<Robots | "unreachable"> {
  const now = deps.now?.() ?? Date.now()
  const cached = robotsCache.get(origin)
  if (cached && cached.expires > now) return cached.robots
  let robots: Robots | "unreachable"
  try {
    const doc = await fetchDocument(`${origin}/robots.txt`, {
      lookupAll: deps.lookupAll,
      policy: deps.policy,
      userAgent: userAgent(deps.site),
      accept: "text/plain,*/*;q=0.5",
      contentTypes: /.*/,
      maxBytes: ROBOTS_MAX_BYTES,
      // The RFC asks crawlers to follow at least five.
      maxRedirects: 5,
      timeoutMs: ROBOTS_TIMEOUT_MS,
    })
    // An HTML page instead of a robots.txt (a soft 404): no rules.
    robots = /<html[\s>]/i.test(doc.body.slice(0, 2000)) ? { groups: [] } : parseRobots(doc.body)
  } catch (error) {
    if (error instanceof BlockedUrlError) throw error
    const status = error instanceof MetadataFetchError ? error.status : null
    // RFC 9309: "unavailable" (4xx) means no rules; "unreachable" (5xx, no answer) means don't crawl.
    robots = status !== null && status >= 400 && status < 500 ? { groups: [] } : "unreachable"
  }
  if (robotsCache.size >= ROBOTS_CACHE_MAX) robotsCache.delete(robotsCache.keys().next().value!)
  robotsCache.set(origin, { robots, expires: now + (robots === "unreachable" ? ROBOTS_ERROR_TTL_MS : ROBOTS_TTL_MS) })
  return robots
}

/** A price without a currency on a national shop: the country's currency. Others stay unknown. */
const TLD_CURRENCY: Record<string, string> = { cz: "CZK", sk: "EUR", de: "EUR", at: "EUR", fr: "EUR", it: "EUR", es: "EUR", nl: "EUR", pl: "PLN", uk: "GBP", hu: "HUF" }

export function currencyFromHost(url: string) {
  try {
    return TLD_CURRENCY[new URL(url).hostname.split(".").pop() ?? ""] ?? null
  } catch {
    return null
  }
}

export type PageCheck = {
  outcome: CheckOutcome
  /** What the page said; null when it couldn't be read. */
  product: ProductData | null
  /** Where the page ended up after redirects. */
  finalUrl: string | null
  /** For the logs: "status 403", "timed out", "robots.txt"… */
  detail: string
}

/**
 * A refused address is for good ("invalid"); a host that doesn't resolve may
 * be a DNS hiccup, so it counts as a failed try (after MAX_FAILURES in a row:
 * "unreachable").
 */
function blockedOutcome(error: BlockedUrlError): CheckOutcome {
  return error.message.endsWith("host not found") ? { kind: "error" } : { kind: "invalid" }
}

/** Fetches `url` once (robots.txt permitting) and reads its structured price. Never throws. */
export async function checkPage(url: string, deps: CheckDeps = {}): Promise<PageCheck> {
  const fail = (outcome: CheckOutcome, detail: string): PageCheck => ({ outcome, product: null, finalUrl: null, detail })
  const checked = checkUrl(url, deps.policy)
  if (!checked.ok) return fail({ kind: "invalid" }, checked.reason)
  const target = checked.url
  try {
    const robots = await robotsFor(target.origin, deps)
    if (robots === "unreachable") return fail({ kind: "error" }, "robots.txt unreachable")
    if (!isAllowed(robots, BOT_TOKEN, `${target.pathname}${target.search}`)) return fail({ kind: "robots" }, "robots.txt")
  } catch (error) {
    if (error instanceof BlockedUrlError) return fail(blockedOutcome(error), error.message)
    return fail({ kind: "error" }, "robots.txt failed")
  }
  let page: { body: string; finalUrl: string }
  try {
    page = await fetchDocument(target.href, {
      lookupAll: deps.lookupAll,
      policy: deps.policy,
      userAgent: userAgent(deps.site),
      maxBytes: PAGE_MAX_BYTES,
      timeoutMs: PAGE_TIMEOUT_MS,
    })
  } catch (error) {
    if (error instanceof BlockedUrlError) return fail(blockedOutcome(error), error.message)
    if (error instanceof MetadataFetchError) {
      if (error.status !== null) return fail(outcomeOfStatus(error.status), error.message)
      if (error.message === "not an HTML page") return fail({ kind: "no-price" }, error.message)
      return fail({ kind: "error" }, error.message)
    }
    return fail({ kind: "error" }, error instanceof Error ? error.message : "failed")
  }
  const product = extractProduct(page.body, page.finalUrl)
  if (product.priceMinor !== null && !product.currency) product.currency = currencyFromHost(page.finalUrl)
  if (product.priceMinor === null || !product.currency) {
    return { outcome: { kind: "no-price" }, product: { ...product, priceMinor: null, currency: null }, finalUrl: page.finalUrl, detail: "no structured price" }
  }
  return { outcome: { kind: "ok" }, product, finalUrl: page.finalUrl, detail: product.source ?? "" }
}
