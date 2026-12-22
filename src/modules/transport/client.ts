import "server-only"
import { parseBoard, type Board } from "./lib/board"
import { golemioConfig, OFF_MESSAGE } from "./lib/config"
import { fixtureBoard, fixtureStops } from "./lib/fixture"
import { memo } from "./lib/memo"
import { groupStops, parseStopsPage, searchStops as search, type StopGroup } from "./lib/stops"

// Golemio (api.golemio.cz), Prague's open data: PID departure boards and the
// stop list. Called from the server only, with the owner's key in the
// X-Access-Token header (lib/config.ts), so the browser never talks to it
// and src/core/csp.ts stays as it is.
//
// Cached in this process (lib/memo.ts): a board for 25 s (Today refreshes
// every 30 s, so one fetch serves each refresh; the minutes are counted
// from the departure times, so they stay right), the last good board for
// 3 minutes more when Golemio fails; the stop list for a day. A cold fetch
// gives up after TIMEOUT_MS, so a slow Golemio holds one tile, never the
// dashboard.

const BASE = "https://api.golemio.cz"
const TIMEOUT_MS = 4000
/** The stop list is a few MB: more time, and it's fetched once a day. */
const STOPS_TIMEOUT_MS = 20_000
const STOPS_PAGE = 10_000
const STOPS_MAX_PAGES = 4

/** Departures are switched off (no GOLEMIO_API_KEY). */
export class TransportOffError extends Error {
  constructor() {
    super(OFF_MESSAGE)
  }
}

/** Golemio answered with an error status (401: the key; 429: too many requests). */
export class GolemioError extends Error {
  constructor(readonly status: number) {
    super(status === 401 || status === 403 ? "Golemio refused the key. Check GOLEMIO_API_KEY on the server." : `Golemio answered ${status}.`)
  }
}

export function transportEnabled(): boolean {
  return golemioConfig().enabled
}

async function golemio(path: string, params: [string, string][], timeout: number): Promise<unknown> {
  const config = golemioConfig()
  if (config.fixture) {
    const ids = params.filter(([k]) => k === "ids[]").map(([, v]) => v)
    const num = (key: string) => Number(params.find(([k]) => k === key)?.[1]) || undefined
    return path.startsWith("/v2/gtfs/stops") ? fixtureStops() : fixtureBoard(ids, new Date(), { minutesAfter: num("minutesAfter"), limit: num("limit") })
  }
  if (!config.apiKey) throw new TransportOffError()
  const url = new URL(path, BASE)
  for (const [key, value] of params) url.searchParams.append(key, value)
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: { accept: "application/json", "x-access-token": config.apiKey },
    cache: "no-store",
  })
  if (!res.ok) throw new GolemioError(res.status)
  return res.json()
}

const boards = memo<Board>({ freshMs: 25_000, staleMs: 3 * 60_000 })
const stopList = memo<StopGroup[]>({ freshMs: 24 * 3600_000, staleMs: 7 * 24 * 3600_000, maxEntries: 1 })

export type BoardQuery = { stopIds: readonly string[]; limit: number; minutesAfter: number }

/** Departures from `stopIds` (GTFS ids), soonest first. Throws when Golemio is off, down or slow. */
export async function fetchBoard({ stopIds, limit, minutesAfter }: BoardQuery): Promise<Board> {
  const ids = [...new Set(stopIds)].sort()
  const key = `${ids.join(",")}|${limit}|${minutesAfter}`
  return boards.get(key, async () => {
    const json = await golemio(
      "/v2/pid/departureboards",
      [
        ...ids.map((id): [string, string] => ["ids[]", id]),
        ["minutesBefore", "0"],
        ["minutesAfter", String(minutesAfter)],
        ["limit", String(limit)],
        ["mode", "departures"],
        ["order", "real"],
        ["skip[]", "canceled"],
        ["preferredTimezone", "Europe_Prague"],
      ],
      TIMEOUT_MS,
    )
    return parseBoard(json, new Date())
  })
}

/** Every PID stop, grouped by name and node; fetched once a day. */
async function allStops(): Promise<StopGroup[]> {
  return stopList.get("all", async () => {
    const platforms: ReturnType<typeof parseStopsPage> = []
    for (let page = 0; page < STOPS_MAX_PAGES; page++) {
      const json = await golemio(
        "/v2/gtfs/stops",
        [
          ["locationTypes[]", "0"],
          ["limit", String(STOPS_PAGE)],
          ["offset", String(page * STOPS_PAGE)],
        ],
        STOPS_TIMEOUT_MS,
      )
      const rows = parseStopsPage(json)
      platforms.push(...rows)
      const features = (json as { features?: unknown[] }).features?.length ?? 0
      if (features < STOPS_PAGE) break
    }
    if (platforms.length === 0) throw new Error("Golemio sent an empty stop list")
    return groupStops(platforms)
  })
}

/** Stops whose name matches `query`, best first. Throws when Golemio is off or can't be reached. */
export async function findStops(query: string, limit = 8): Promise<StopGroup[]> {
  return search(await allStops(), query, limit)
}

/** The stop (name + node) a platform belongs to, from the stop list: osbot's buttons carry a platform id. */
export async function stopOfPlatform(platformId: string): Promise<StopGroup | null> {
  return (await allStops()).find((g) => g.platforms.some((p) => p.id === platformId)) ?? null
}
