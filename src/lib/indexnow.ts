// IndexNow (https://www.indexnow.org/documentation): tell Bing, Seznam, Yandex,
// Naver and the other participating engines that public pages were added,
// changed or removed. One POST to api.indexnow.org is shared with every
// participating engine (Seznam included: search.seznam.cz is on
// indexnow.org/searchengines.json), so nothing is sent to each engine.
//
// Pure module (no server-only imports): what gets submitted, the request and
// how each response is read are unit tested here. The sync that reads the
// sitemap and keeps the record lives in src/modules/ops/indexnow.ts.

import { createHmac } from "node:crypto"
import { MIN_SECRET_LENGTH, signatureHeaderNames } from "./signed-request"

/**
 * The site's IndexNow key. Public by design: engines fetch it from
 * https://anwar-os.com/<key>.txt (public/<key>.txt, the same string) to check
 * the submitter owns the host. Changing it means renaming that file too.
 */
export const INDEXNOW_KEY = "ec15848a8983c68f452d02217e45aaef"

/** The key file's path, at the site root so the key covers every URL on the host. */
export const INDEXNOW_KEY_PATH = `/${INDEXNOW_KEY}.txt`

/** The shared endpoint: one submission reaches every participating engine. */
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow"

/**
 * The only origin that submits. Dev, tests, CI and e2e run with other origins
 * (http://localhost:3000, …), so they never reach IndexNow.
 */
export const INDEXNOW_ORIGIN = "https://anwar-os.com"

/** The protocol's limit per POST. */
export const INDEXNOW_MAX_URLS = 10_000

/** After a 429, nothing is sent for this long. */
export const INDEXNOW_COOLDOWN_MS = 60 * 60 * 1000

/** A burst of saves becomes one submission: this long after the last change… */
export const INDEXNOW_DEBOUNCE_MS = 2 * 60 * 1000
/** …but no later than this after the first one. */
export const INDEXNOW_MAX_WAIT_MS = 10 * 60 * 1000

/**
 * Whether this process may submit: a production build serving the real host.
 * INDEXNOW=off turns it off there too (an escape hatch, no restart of anything else needed).
 */
export function indexNowEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if (env.NODE_ENV !== "production") return false
  if ((env.INDEXNOW ?? "").trim().toLowerCase() === "off") return false
  try {
    return new URL(env.BETTER_AUTH_URL?.trim() ?? "").origin === INDEXNOW_ORIGIN
  } catch {
    return false
  }
}

/** One sitemap URL and its lastmod; null for pages that only change with the code (tools, forms). */
export type IndexNowEntry = { url: string; lastmod: Date | null }

export type IndexNowPlan = {
  /** Every URL to send: new, changed and removed. */
  urls: string[]
  /** What the record should hold for the new and changed ones once they're accepted. */
  upsert: IndexNowEntry[]
  /** Gone from the sitemap: sent once (the engines find the 404) and dropped from the record. */
  remove: string[]
}

const sameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null)

/**
 * What changed since the last accepted submission (`record`):
 * - a URL the record doesn't have (first run: all of them; later, a new
 *   note, project or tool page);
 * - a URL whose lastmod moved (an edited article, the CV, /now);
 * - a URL that left the sitemap (unpublished, deleted).
 * Pages without a lastmod of their own only change with a deploy; resending
 * them after every deploy would be noise, so they're sent once, when new.
 */
export function planIndexNow(current: readonly IndexNowEntry[], record: readonly IndexNowEntry[]): IndexNowPlan {
  const known = new Map(record.map((r) => [r.url, r.lastmod]))
  const upsert: IndexNowEntry[] = []
  const seen = new Set<string>()
  for (const entry of current) {
    if (seen.has(entry.url)) continue
    seen.add(entry.url)
    if (!known.has(entry.url)) upsert.push(entry)
    else if (entry.lastmod && !sameTime(entry.lastmod, known.get(entry.url) ?? null)) upsert.push(entry)
  }
  const remove = record.map((r) => r.url).filter((url) => !seen.has(url))
  return { urls: [...upsert.map((e) => e.url), ...remove], upsert, remove }
}

/** The sitemap's entries as IndexNow entries (lastModified is a Date or an ISO string there). */
export function toIndexNowEntries(entries: readonly { url: string; lastModified?: string | Date }[]): IndexNowEntry[] {
  return entries.map((e) => {
    const t = e.lastModified === undefined ? NaN : new Date(e.lastModified).getTime()
    return { url: e.url, lastmod: Number.isFinite(t) ? new Date(t) : null }
  })
}

export type IndexNowBody = { host: string; key: string; keyLocation: string; urlList: string[] }

/** The JSON body for one batch. Every URL must be on `origin` (else IndexNow answers 422). */
export function indexNowBody(origin: string, urls: readonly string[]): IndexNowBody {
  const base = new URL(origin)
  return {
    host: base.host,
    key: INDEXNOW_KEY,
    keyLocation: new URL(INDEXNOW_KEY_PATH, base).toString(),
    urlList: [...urls],
  }
}

/** What the response codes mean (indexnow.org/documentation, "Response format"). */
export function describeIndexNowStatus(status: number): string {
  switch (status) {
    case 200:
      return "OK: URLs received"
    case 202:
      return "Accepted: URLs received, key check pending"
    case 400:
      return "Bad request: invalid format"
    case 403:
      return "Forbidden: key not valid (key file missing or different)"
    case 422:
      return "Unprocessable: URLs not on this host, or the key doesn't match"
    case 429:
      return "Too many requests: paused for an hour"
    default:
      return `HTTP ${status}`
  }
}

export type IndexNowResult =
  | { ok: true; status: number; batches: number }
  | { ok: false; status: number | null; error: string }

/**
 * Sends `urls` in batches of INDEXNOW_MAX_URLS. 200 and 202 count as
 * delivered; anything else stops at that batch (the caller keeps the record as
 * it was, so the next run sends them again).
 */
export async function submitIndexNow(
  origin: string,
  urls: readonly string[],
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 15_000,
): Promise<IndexNowResult> {
  let status = 200
  let batches = 0
  for (let i = 0; i < urls.length; i += INDEXNOW_MAX_URLS) {
    let response: Response
    try {
      response = await fetchImpl(INDEXNOW_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(indexNowBody(origin, urls.slice(i, i + INDEXNOW_MAX_URLS))),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (error) {
      const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
      return { ok: false, status: null, error: timedOut ? `No answer within ${timeoutMs / 1000} s` : `Network error: ${errorText(error)}` }
    }
    // The body is empty or a short message; read it so the connection is freed.
    const text = (await response.text().catch(() => "")).trim().slice(0, 300)
    if (response.status !== 200 && response.status !== 202) {
      const what = describeIndexNowStatus(response.status)
      return { ok: false, status: response.status, error: text ? `${what} (${text})` : what }
    }
    // One 202 (key check pending) is worth showing over the other batches' 200.
    status = status === 202 ? 202 : response.status
    batches++
  }
  return { ok: true, status, batches }
}

function errorText(error: unknown) {
  const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : ""
  return `${error instanceof Error ? error.message : String(error)}${cause}`.slice(0, 300)
}

/** The site-relative paths of `urls`, for the record of a run ("/tools/qr", "/writing/x"). */
export function toPaths(urls: readonly string[]): string[] {
  return urls.map((u) => {
    try {
      const url = new URL(u)
      return url.pathname + url.search
    } catch {
      return u
    }
  })
}

// ---------------------------------------------------------------------------
// The internal sync endpoint (POST /api/internal/indexnow/sync)
// ---------------------------------------------------------------------------

/** Called by infra/deploy.sh (inside the web container) and by web itself after content changes. */
export const INDEXNOW_SYNC_PATH = "/api/internal/indexnow/sync"

export const INDEXNOW_SIGNATURE_HEADERS = signatureHeaderNames("x-indexnow")

/**
 * Domain-separation label for the endpoint's secret. infra/deploy.sh derives
 * the same secret inside the web container; keep the two in step
 * (src/lib/indexnow.test.ts runs deploy.sh's script against this).
 */
export const INDEXNOW_SECRET_LABEL = "anwar-os indexnow sync v1"

/**
 * The endpoint's HMAC secret, derived from BETTER_AUTH_SECRET so there is no
 * extra secret to set up: only something that already holds web's auth secret
 * (web itself, or `docker compose exec web` on the server) can sign. Undefined
 * when that secret is missing or short (the endpoint then answers 404).
 */
export function indexNowApiSecret(authSecret: string | undefined): string | undefined {
  if (!authSecret || authSecret.length < MIN_SECRET_LENGTH) return undefined
  return createHmac("sha256", authSecret).update(INDEXNOW_SECRET_LABEL, "utf8").digest("hex")
}
