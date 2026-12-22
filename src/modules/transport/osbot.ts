import "server-only"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { OsbotApiError } from "@/modules/osbot/api"
import { boardOf, botDepartures, readStops, subtitleOf } from "./actions"
import { findStops, stopOfPlatform, TransportOffError, transportEnabled } from "./client"
import { clockTime } from "./lib/departures"
import { OFF_MESSAGE } from "./lib/config"
import { fold, platformsLabel, zoneLabel, type StopGroup } from "./lib/stops"
import type { SavedStop, StopBoard } from "./schema"

// What osbot's /bus (alias /tram) needs: the saved stops' next departures
// (all of them, or one), and any stop by name (/bus Anděl): one board when
// the name is clear, else the matches as buttons. Runs inside actAs(owner)
// (the osbot API wrapper), so RLS scopes the saved stops to the owner.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** Departures per stop on the overview of several stops, and on one stop's own view. */
const OVERVIEW_DEPARTURES = 3
const STOP_DEPARTURES = 6
const MATCHES = 6

export const transportQueryInput = z.object({
  /** A saved stop's own view. */
  stop: z.uuid().optional(),
  /** /bus <stop name>. */
  q: z.string().trim().min(1).max(60).optional(),
  /** A stop found by name, by one of its platforms (a match button). */
  platform: z
    .string()
    .regex(/^[A-Za-z0-9]{1,40}$/)
    .optional(),
})

export type BotBoard = Omit<StopBoard, "departures"> & {
  /** The platform a looked-up stop is reached by again (🔄 Refresh); null for a saved stop. */
  platform: string | null
  departures: ReturnType<typeof botDepartures>
}

export type TransportReply =
  | { kind: "none"; url: string }
  | { kind: "boards"; view: "all" | "stop" | "lookup"; boards: BotBoard[]; stops: { id: string; title: string }[]; time: string; url: string }
  | { kind: "matches"; query: string; matches: { platform: string; name: string; detail: string }[]; url: string }

const off = () => new OsbotApiError(503, "transport_disabled", OFF_MESSAGE)
const unreachable = () => new OsbotApiError(502, "transport_unavailable", "Golemio isn't answering. Try again in a minute.")

function toBot(board: StopBoard, now: Date, timezone: string, platform: string | null = null): BotBoard {
  return { ...board, platform, departures: botDepartures(board, now, timezone) }
}

const savedSource = (s: SavedStop) => ({ id: s.id, title: s.label || s.name, subtitle: subtitleOf(s), stopIds: s.stopIds, lines: s.lines })
const lookupSource = (g: StopGroup) => ({
  id: null,
  title: g.name,
  subtitle: [zoneLabel(g.zone), platformsLabel(g.platforms.map((p) => p.code))].filter(Boolean).join(" · "),
  stopIds: g.platforms.map((p) => p.id),
  lines: [] as string[],
})

/** Stop search, with Golemio's failures turned into messages the bot can show. */
async function search<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof TransportOffError) throw off()
    console.warn("transport: stop search for osbot failed:", error instanceof Error ? error.message : error)
    throw unreachable()
  }
}

/** /bus, /bus <name>, and the buttons on its messages. */
export async function transportReply(input: z.infer<typeof transportQueryInput>, timezone: string, now = new Date()): Promise<TransportReply> {
  if (!transportEnabled()) throw off()
  const url = `${baseUrl()}/app/transport`
  const time = clockTime(now.toISOString(), timezone)
  const stops = await asViewer(readStops)
  const stopList = stops.map((s) => ({ id: s.id, title: s.label || s.name }))
  const boards = async (sources: Parameters<typeof boardOf>[0][], limit: number) => {
    try {
      return await Promise.all(sources.map((s) => boardOf(s, now, limit)))
    } catch (error) {
      if (error instanceof TransportOffError) throw off()
      throw error
    }
  }

  if (input.platform) {
    const group = await search(() => stopOfPlatform(input.platform!))
    if (!group) throw new OsbotApiError(404, "gone", "That stop isn't in PID's list any more.")
    const [board] = await boards([lookupSource(group)], STOP_DEPARTURES)
    return { kind: "boards", view: "lookup", boards: [toBot(board!, now, timezone, input.platform)], stops: stopList, time, url }
  }

  if (input.q) {
    const matches = await search(() => findStops(input.q!, MATCHES))
    const q = fold(input.q)
    const exact = matches.filter((g) => fold(g.name) === q)
    // A clear name (one stop called that, or a single match) goes straight to its board.
    const pick = exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : undefined
    if (pick) {
      const [board] = await boards([lookupSource(pick)], STOP_DEPARTURES)
      return { kind: "boards", view: "lookup", boards: [toBot(board!, now, timezone, pick.platforms[0]!.id)], stops: stopList, time, url }
    }
    return {
      kind: "matches",
      query: input.q,
      matches: matches.map((g) => ({
        platform: g.platforms[0]!.id,
        name: g.name,
        detail: [zoneLabel(g.zone), platformsLabel(g.platforms.map((p) => p.code))].filter(Boolean).join(" · "),
      })),
      url,
    }
  }

  if (stops.length === 0) return { kind: "none", url }
  if (input.stop) {
    const stop = stops.find((s) => s.id === input.stop)
    if (!stop) throw new OsbotApiError(404, "gone", "That stop isn't saved any more.")
    const [board] = await boards([savedSource(stop)], STOP_DEPARTURES)
    return { kind: "boards", view: "stop", boards: [toBot(board!, now, timezone)], stops: stopList, time, url }
  }
  const all = await boards(stops.map(savedSource), stops.length === 1 ? STOP_DEPARTURES : OVERVIEW_DEPARTURES)
  return { kind: "boards", view: stops.length === 1 ? "stop" : "all", boards: all.map((b) => toBot(b, now, timezone)), stops: stopList, time, url }
}
