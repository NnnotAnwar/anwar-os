import { z } from "zod"
import { modeOf, type Mode } from "./modes"

// Golemio's PID departure board (GET /v2/pid/departureboards), read leniently:
// a field Golemio drops or nulls must not cost the whole board, and a
// departure without a time is skipped. Pure; client.ts does the fetching.

/** One departure, as the app keeps it. Times are ISO strings (UTC). */
export type Departure = {
  /** "22", "A", "S7". */
  line: string
  mode: Mode
  /** Where it's going ("Bílá Hora"). */
  headsign: string
  /** The GTFS stop it leaves from and its platform code ("A"), when known. */
  stopId: string
  platform: string | null
  /** Expected departure, delay included; the timetable time when there is no live data. */
  at: string
  scheduled: string
  /** Whole minutes late (negative = early); null without live data. */
  delay: number | null
  wheelchair: boolean
  /** null = unknown (Golemio only knows it for some vehicles). */
  airCon: boolean | null
  night: boolean
  /** Trip id: React keys, and telling two departures of one line apart. */
  trip: string
}

export type Board = {
  departures: Departure[]
  /** Disruption notices for these stops (English when Golemio has it). */
  notices: string[]
  /** When Golemio answered (ISO). */
  fetchedAt: string
}

const timestamp = z
  .object({ predicted: z.string().nullish(), scheduled: z.string().nullish() })
  .nullish()
  .catch(null)

const departureSchema = z.object({
  departure_timestamp: timestamp,
  arrival_timestamp: timestamp,
  delay: z
    .object({ is_available: z.boolean().nullish(), minutes: z.number().nullish() })
    .nullish()
    .catch(null),
  route: z
    .object({ short_name: z.string().nullish(), type: z.number().nullish(), is_night: z.boolean().nullish() })
    .nullish()
    .catch(null),
  stop: z.object({ id: z.string().nullish(), platform_code: z.string().nullish() }).nullish().catch(null),
  trip: z
    .object({
      headsign: z.string().nullish(),
      id: z.string().nullish(),
      is_canceled: z.boolean().nullish(),
      is_wheelchair_accessible: z.boolean().nullish(),
      is_air_conditioned: z.boolean().nullish(),
    })
    .nullish()
    .catch(null),
})

const infotextSchema = z.object({ text: z.string().nullish(), text_en: z.string().nullish() })

const boardSchema = z.object({
  departures: z.array(z.unknown()).nullish(),
  infotexts: z.array(z.unknown()).nullish(),
})

const validTime = (value: string | null | undefined) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null)

function parseDeparture(raw: unknown): Departure | null {
  const parsed = departureSchema.safeParse(raw)
  if (!parsed.success) return null
  const d = parsed.data
  if (d.trip?.is_canceled) return null
  const scheduled = validTime(d.departure_timestamp?.scheduled) ?? validTime(d.arrival_timestamp?.scheduled)
  const at = validTime(d.departure_timestamp?.predicted) ?? validTime(d.arrival_timestamp?.predicted) ?? scheduled
  if (!at || !scheduled) return null
  const line = d.route?.short_name?.trim() ?? ""
  if (!line) return null
  const live = d.delay?.is_available === true && typeof d.delay.minutes === "number"
  return {
    line,
    mode: modeOf(d.route?.type),
    headsign: d.trip?.headsign?.trim() || "—",
    stopId: d.stop?.id ?? "",
    platform: d.stop?.platform_code?.trim() || null,
    at,
    scheduled,
    delay: live ? Math.trunc(d.delay!.minutes!) : null,
    wheelchair: d.trip?.is_wheelchair_accessible === true,
    airCon: typeof d.trip?.is_air_conditioned === "boolean" ? d.trip.is_air_conditioned : null,
    night: d.route?.is_night === true,
    trip: d.trip?.id ?? `${line}-${at}`,
  }
}

/** A departure board from Golemio's JSON, soonest first. Throws only when the shape is unrecognisable. */
export function parseBoard(json: unknown, fetchedAt: Date): Board {
  const board = boardSchema.parse(json)
  const departures = (board.departures ?? []).map(parseDeparture).filter((d): d is Departure => d !== null)
  departures.sort((a, b) => a.at.localeCompare(b.at))
  const notices = new Set<string>()
  for (const raw of board.infotexts ?? []) {
    const info = infotextSchema.safeParse(raw)
    const text = info.success ? (info.data.text_en?.trim() || info.data.text?.trim() || "") : ""
    if (text) notices.add(text.slice(0, 300))
  }
  return { departures, notices: [...notices].slice(0, 3), fetchedAt: fetchedAt.toISOString() }
}
