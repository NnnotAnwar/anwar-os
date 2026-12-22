import { z } from "zod"
import type { Departure } from "./lib/board"
import type { StopGroup } from "./lib/stops"

// Inputs (zod, shared by the server actions, MCP/REST and osbot) and the
// shapes the module hands out. Client-safe: no server imports.

export const MAX_STOPS = 12

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time like 06:00.")
const gtfsId = z.string().regex(/^[A-Za-z0-9]{1,40}$/, "Pick the stop from the search.")
const line = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{1,8}$/, "Lines look like 22, 137 or B.")
  .transform((l) => l.toUpperCase())

export const saveStopInput = z
  .object({
    /** Present when editing a saved stop. */
    id: z.uuid().optional(),
    name: z.string().trim().min(1, "Pick a stop.").max(80),
    label: z.string().trim().max(60, "Keep the label under 60 characters.").default(""),
    stopIds: z.array(gtfsId).min(1, "Pick at least one platform.").max(30),
    platforms: z.array(z.string().trim().max(8)).max(30).default([]),
    lines: z.array(line).max(20, "Up to 20 lines.").default([]),
    /** Shown on Today only between these times (owner's clock); both or neither. */
    showFrom: clock.nullable().default(null),
    showUntil: clock.nullable().default(null),
  })
  .refine((v) => (v.showFrom === null) === (v.showUntil === null), { message: "Give both times, or neither.", path: ["showUntil"] })
  .refine((v) => v.showFrom === null || v.showFrom !== v.showUntil, { message: "The window needs two different times.", path: ["showUntil"] })
export type SaveStopInput = z.input<typeof saveStopInput>

export const stopIdInput = z.object({ id: z.uuid() })
export const moveStopInput = z.object({ id: z.uuid(), direction: z.enum(["up", "down"]) })
export const searchInput = z.object({ query: z.string().trim().min(2, "Type at least two letters.").max(60) })
export const platformsInput = z.object({ stopIds: z.array(gtfsId).min(1).max(30) })

export const departuresInput = z.object({
  /** A saved stop; without it (and without `query`), every saved stop. */
  id: z.uuid().optional(),
  /** Any stop by name: the best match, all its platforms. */
  query: z.string().trim().min(2).max(60).optional(),
  limit: z.int().min(1).max(30).default(8),
})

/** A saved stop as the app hands it out. Times as "HH:MM". */
export type SavedStop = {
  id: string
  name: string
  label: string
  stopIds: string[]
  platforms: string[]
  lines: string[]
  showFrom: string | null
  showUntil: string | null
  position: number
}

/** One stop's board: what Today, the page and osbot render. */
export type StopBoard = {
  /** The saved stop's id, or null for a stop looked up by name. */
  id: string | null
  /** The label, or the stop's name. */
  title: string
  /** The stop's name under a label; "Platforms A, B"; the lines filter. */
  subtitle: string
  departures: Departure[]
  notices: string[]
  /** When Golemio answered (ISO); null when it couldn't be reached. */
  fetchedAt: string | null
  /** True when Golemio couldn't be reached and nothing was cached. */
  unavailable: boolean
}

/** A search result: a stop and how it can be told apart. */
export type StopMatch = StopGroup & { zoneLabel: string; platformsLabel: string }

/** What leaves from one platform in the next hour or so: to pick platforms by direction. */
export type PlatformPreview = { id: string; code: string; lines: { line: string; mode: Departure["mode"]; night: boolean }[]; headsigns: string[] }
