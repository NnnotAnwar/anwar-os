import "server-only"
import { cacheLife } from "next/cache"
import { lookupUrl, parseLookup } from "./lib/lookup"
import { lookupSources, type MediaCandidate, type MediaKind, type MediaLookup } from "./schema"

// The lookups behind "Find a book / film / series" in the editor (sources and
// licences: lib/lookup.ts). Server only, so the browser never talks to them and
// the CSP's connect-src stays as it is; covers are plain https images, which
// img-src already allows. A cold lookup gives up after TIMEOUT_MS and the
// editor says so; typing the details by hand always works.

const TIMEOUT_MS = 5000
const USER_AGENT = "anwar.os media lookup"

async function cachedLookup(kind: MediaKind, query: string): Promise<MediaCandidate[]> {
  "use cache"
  cacheLife("days")
  const res = await fetch(lookupUrl(kind, query), {
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: "application/json", "user-agent": USER_AGENT },
  })
  if (!res.ok) throw new Error(`${lookupSources[kind].name} answered ${res.status}`)
  // Thrown errors aren't cached: the next lookup tries again.
  return parseLookup(kind, await res.json())
}

/** Matches for `query`, best first; `unavailable` when the source is down, slow or odd. */
export async function lookupMedia(kind: MediaKind, query: string): Promise<MediaLookup> {
  const source = lookupSources[kind].source
  try {
    return { source, results: await cachedLookup(kind, query.trim().toLowerCase()), unavailable: false }
  } catch (error) {
    console.warn(`media: ${source} lookup unavailable:`, error instanceof Error ? error.message : error)
    return { source, results: [], unavailable: true }
  }
}
