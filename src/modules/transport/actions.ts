import "server-only"
import { asc, count, eq, max } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { transportStops as t } from "@/db/schema"
import { fetchBoard, findStops, TransportOffError, transportEnabled } from "./client"
import { botLine, delayLabel, fromMinutes, inWindow, minuteOfDay, toMinutes, upcoming, whenLabel } from "./lib/departures"
import { modeEmoji } from "./lib/modes"
import { platformsLabel, zoneLabel } from "./lib/stops"
import {
  departuresInput,
  MAX_STOPS,
  moveStopInput,
  platformsInput,
  saveStopInput,
  searchInput,
  stopIdInput,
  type PlatformPreview,
  type SavedStop,
  type StopBoard,
  type StopMatch,
} from "./schema"

/** A message the UI and the bot can show as is (too many stops, a stop gone…). */
export class TransportInputError extends Error {}

export { TransportOffError }

/** How far ahead a board looks, in minutes. */
const AHEAD_MINUTES = 120
/** Today shows at most this many stops (those in their time window), this many departures each. */
export const TODAY_STOPS = 3
export const TODAY_DEPARTURES = 4

const columns = {
  id: t.id,
  name: t.name,
  label: t.label,
  stopIds: t.stopIds,
  platforms: t.platforms,
  lines: t.lines,
  showFrom: t.showFrom,
  showUntil: t.showUntil,
  position: t.position,
}

type Row = Omit<SavedStop, "showFrom" | "showUntil"> & { showFrom: number | null; showUntil: number | null }

function toSaved(row: Row): SavedStop {
  return {
    ...row,
    showFrom: row.showFrom === null ? null : fromMinutes(row.showFrom),
    showUntil: row.showUntil === null ? null : fromMinutes(row.showUntil),
  }
}

/** The viewer's saved stops (RLS scopes them), first first. */
export async function readStops(tx: Tx): Promise<SavedStop[]> {
  const rows = await tx.select(columns).from(t).orderBy(asc(t.position), asc(t.createdAt))
  return rows.map(toSaved)
}

/** "Malostranská · Platform A · 22, 12 only" under a stop's title. */
export function subtitleOf(stop: Pick<SavedStop, "name" | "label" | "platforms" | "lines">): string {
  return [stop.label ? stop.name : "", platformsLabel(stop.platforms), stop.lines.length ? `${stop.lines.join(", ")} only` : ""].filter(Boolean).join(" · ")
}

type BoardSource = { id: string | null; title: string; subtitle: string; stopIds: readonly string[]; lines: readonly string[] }

/**
 * One stop's next departures. Golemio being slow or down makes this board
 * `unavailable` (the others still show); departures being off throws
 * TransportOffError, which callers turn into "add GOLEMIO_API_KEY".
 */
export async function boardOf(source: BoardSource, now: Date, limit: number): Promise<StopBoard> {
  const base = { id: source.id, title: source.title, subtitle: source.subtitle }
  try {
    // A lines filter drops most of a busy stop's departures: ask for more of them.
    const board = await fetchBoard({ stopIds: source.stopIds, limit: source.lines.length ? 60 : Math.max(20, limit + 6), minutesAfter: AHEAD_MINUTES })
    return {
      ...base,
      departures: upcoming(board.departures, now, { lines: source.lines, limit }),
      notices: board.notices,
      fetchedAt: board.fetchedAt,
      unavailable: false,
    }
  } catch (error) {
    if (error instanceof TransportOffError) throw error
    console.warn("transport: board unavailable:", error instanceof Error ? error.message : error)
    return { ...base, departures: [], notices: [], fetchedAt: null, unavailable: true }
  }
}

/** A saved stop's Today window in minutes since midnight. */
const windowOf = (s: SavedStop) => ({
  showFrom: s.showFrom === null ? null : toMinutes(s.showFrom),
  showUntil: s.showUntil === null ? null : toMinutes(s.showUntil),
})

const savedSource = (s: SavedStop): BoardSource => ({ id: s.id, title: s.label || s.name, subtitle: subtitleOf(s), stopIds: s.stopIds, lines: s.lines })

export type Boards = {
  /** False without GOLEMIO_API_KEY: nothing was fetched. */
  enabled: boolean
  /** Every saved stop (the page manages them; Today only counts them). */
  stops: SavedStop[]
  boards: StopBoard[]
  /** The server's clock when this was made (ISO): the first render counts minutes from it. */
  now: string
  timezone: string
}

/**
 * Boards for the saved stops. `today`: only those in their time window now
 * (owner's clock), at most TODAY_STOPS; otherwise all of them.
 */
export async function savedBoards({ today = false, limit = 8 }: { today?: boolean; limit?: number } = {}): Promise<Boards> {
  const viewer = await requireViewer()
  const stops = await asViewer(readStops)
  const now = new Date()
  const base = { stops, now: now.toISOString(), timezone: viewer.timezone }
  if (!transportEnabled()) return { ...base, enabled: false, boards: [] }
  const minute = minuteOfDay(now, viewer.timezone)
  const shown = today
    ? stops.filter((s) => inWindow(windowOf(s), minute)).slice(0, TODAY_STOPS)
    : stops
  try {
    const boards = await Promise.all(shown.map((s) => boardOf(savedSource(s), now, limit)))
    return { ...base, enabled: true, boards }
  } catch (error) {
    if (error instanceof TransportOffError) return { ...base, enabled: false, boards: [] }
    throw error
  }
}

/** Stops matching `query`, ready to show. Throws TransportOffError, or when Golemio can't be reached. */
export async function searchStops(query: string): Promise<StopMatch[]> {
  const found = await findStops(query)
  return found.map((g) => ({ ...g, zoneLabel: zoneLabel(g.zone), platformsLabel: platformsLabel(g.platforms.map((p) => p.code)) }))
}

/** What leaves from each platform in the next hour: lines and destinations, to choose a direction. */
export async function previewPlatforms(stopIds: readonly string[]): Promise<PlatformPreview[]> {
  const board = await fetchBoard({ stopIds, limit: 100, minutesAfter: 60 })
  return stopIds.map((id) => {
    const here = board.departures.filter((d) => d.stopId === id)
    const lines = new Map<string, PlatformPreview["lines"][number]>()
    for (const d of here) if (!lines.has(d.line)) lines.set(d.line, { line: d.line, mode: d.mode, night: d.night })
    const headsigns = [...new Set(here.map((d) => d.headsign))].slice(0, 4)
    return {
      id,
      code: here.find((d) => d.platform)?.platform ?? "",
      lines: [...lines.values()].sort((a, b) => a.line.localeCompare(b.line, "cs", { numeric: true })),
      headsigns,
    }
  })
}

/** The departures as osbot and the brief get them: plain fields plus the ready line. */
export function botDepartures(board: StopBoard, now: Date, timezone: string) {
  return board.departures.map((d) => {
    const delay = delayLabel(d.delay)
    const when = whenLabel(d.at, now, timezone)
    return {
      line: d.line,
      mode: d.mode,
      emoji: modeEmoji[d.mode],
      headsign: d.headsign,
      platform: d.platform,
      at: d.at,
      when,
      delay,
      text: botLine(d, now, timezone),
    }
  })
}

export type BriefTransport = { title: string; departures: { line: string; emoji: string; when: string; delay: string | null }[] } | null

async function save(input: z.output<typeof saveStopInput>): Promise<SavedStop> {
  const values = {
    name: input.name,
    label: input.label,
    stopIds: [...new Set(input.stopIds)],
    platforms: input.platforms.filter(Boolean),
    lines: [...new Set(input.lines)],
    showFrom: input.showFrom === null ? null : toMinutes(input.showFrom),
    showUntil: input.showUntil === null ? null : toMinutes(input.showUntil),
  }
  return asViewer(async (tx) => {
    if (input.id) {
      const [row] = await tx.update(t).set(values).where(eq(t.id, input.id)).returning(columns)
      if (!row) throw new TransportInputError("That stop isn't saved any more.")
      return toSaved(row)
    }
    const [{ total, last }] = await tx.select({ total: count(), last: max(t.position) }).from(t)
    if (total >= MAX_STOPS) throw new TransportInputError(`Up to ${MAX_STOPS} stops. Remove one first.`)
    const [row] = await tx
      .insert(t)
      .values({ ...values, position: (last ?? -1) + 1 })
      .returning(columns)
    return toSaved(row!)
  })
}

export const actions = {
  stops: defineAction({
    description: "The owner's saved Prague public transport stops (name, label, platforms, lines filter, Today time window), first first.",
    kind: "read",
    input: z.object({}),
    handler: async () => asViewer(readStops),
  }),

  departures: defineAction({
    description:
      "Next Prague public transport departures (Golemio, real time): from one saved stop (id), from any stop by name (query, best match, all platforms), or from every saved stop. Each departure: line, mode (tram/metro/bus…), headsign, platform, at (ISO, delay included), scheduled, delay in minutes (null = no live data). Throws when GOLEMIO_API_KEY is not set.",
    kind: "read",
    input: departuresInput,
    handler: async ({ id, query, limit }): Promise<StopBoard[]> => {
      if (!transportEnabled()) throw new TransportOffError()
      const now = new Date()
      if (query) {
        const [match] = await findStops(query, 1)
        if (!match) throw new TransportInputError(`No stop called “${query}”.`)
        return [await boardOf({ id: null, title: match.name, subtitle: zoneLabel(match.zone), stopIds: match.platforms.map((p) => p.id), lines: [] }, now, limit)]
      }
      const stops = await asViewer(readStops)
      const chosen = id ? stops.filter((s) => s.id === id) : stops
      if (id && chosen.length === 0) throw new TransportInputError("That stop isn't saved any more.")
      return Promise.all(chosen.map((s) => boardOf(savedSource(s), now, limit)))
    },
  }),

  searchStops: defineAction({
    description: "Finds Prague public transport stops by name (accents optional), best match first, with their platforms (GTFS ids and codes), to pass to saveStop.",
    kind: "read",
    input: searchInput,
    handler: async ({ query }) => searchStops(query),
  }),

  platforms: defineAction({
    description: "For platforms of a stop (GTFS ids from searchStops): the lines and destinations leaving from each in the next hour, to pick a direction.",
    kind: "read",
    input: platformsInput,
    handler: async ({ stopIds }) => previewPlatforms(stopIds),
  }),

  saveStop: defineAction({
    description:
      "Saves a stop (or edits one, with id): name and platform ids from searchStops (all of a stop's platforms, or the ones going the owner's way), optional label like 'Home → work', optional lines filter, optional Today window showFrom/showUntil ('06:00'–'10:00').",
    kind: "write",
    input: saveStopInput,
    // Parsed here too: a direct call (tests, other modules) gets the same defaults and checks.
    handler: async (input) => save(saveStopInput.parse(input)),
  }),

  removeStop: defineAction({
    description: "Removes a saved stop.",
    kind: "write",
    input: stopIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const [row] = await tx.delete(t).where(eq(t.id, id)).returning({ id: t.id })
        if (!row) throw new TransportInputError("That stop isn't saved any more.")
        return { id }
      }),
  }),

  moveStop: defineAction({
    description: "Moves a saved stop up or down the list (the first one is in the morning brief).",
    kind: "write",
    input: moveStopInput,
    handler: async ({ id, direction }) =>
      asViewer(async (tx) => {
        const stops = await readStops(tx)
        const from = stops.findIndex((s) => s.id === id)
        if (from === -1) throw new TransportInputError("That stop isn't saved any more.")
        const to = direction === "up" ? from - 1 : from + 1
        if (to >= 0 && to < stops.length) {
          const order = [...stops]
          ;[order[from], order[to]] = [order[to]!, order[from]!]
          for (const [position, s] of order.entries()) if (s.position !== position) await tx.update(t).set({ position }).where(eq(t.id, s.id))
        }
        return readStops(tx)
      }),
  }),

  brief: defineAction({
    description: "The morning brief's departures line: the first saved stop in its Today window (else the first), next 3 departures; null when off, without stops or when Golemio is unavailable.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<BriefTransport> => {
      if (!transportEnabled()) return null
      const viewer = await requireViewer()
      const stops = await asViewer(readStops)
      if (stops.length === 0) return null
      const now = new Date()
      const minute = minuteOfDay(now, viewer.timezone)
      const stop = stops.find((s) => inWindow(windowOf(s), minute)) ?? stops[0]!
      const board = await boardOf(savedSource(stop), now, 3)
      if (board.unavailable || board.departures.length === 0) return null
      return { title: board.title, departures: botDepartures(board, now, viewer.timezone).map(({ line, emoji, when, delay }) => ({ line, emoji, when, delay })) }
    },
  }),
}
