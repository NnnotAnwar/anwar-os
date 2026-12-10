// Places for the forecast: the default (Prague), the saved one's shape, and
// Open-Meteo's geocoding results. Pure, shared by the server and the picker.
import { z } from "zod"

export type Place = {
  /** "Prague". */
  name: string
  /** "Prague, Czechia". */
  region: string
  latitude: number
  longitude: number
  /** The place's IANA zone. */
  timezone: string
}

/** Where the weather is for until the owner picks somewhere else. */
export const DEFAULT_PLACE: Place = { name: "Prague", region: "Czechia", latitude: 50.088, longitude: 14.421, timezone: "Europe/Prague" }

function isTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export const placeInput = z.object({
  name: z.string().trim().min(1, "Pick a place").max(80),
  region: z.string().trim().max(120).default(""),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.string().trim().min(1).max(64).refine(isTimeZone, "Unknown time zone"),
})

export const searchInput = z.object({
  query: z.string().trim().min(2, "Type at least two letters").max(80),
})

const geocoding = z.object({
  results: z
    .array(
      z.object({
        id: z.number().optional(),
        name: z.string().min(1),
        latitude: z.number(),
        longitude: z.number(),
        timezone: z.string().optional(),
        country: z.string().optional(),
        admin1: z.string().optional(),
      }),
    )
    .optional(),
})

/** Open-Meteo's /v1/search JSON as places; no results is an empty list, an unknown shape throws. */
export function parsePlaces(json: unknown): Place[] {
  const { results = [] } = geocoding.parse(json)
  return results
    .filter((r) => r.timezone && isTimeZone(r.timezone))
    .map((r) => ({
      name: r.name.slice(0, 80),
      // "South Moravian, Czechia"; the region is left out when it repeats the name.
      region: [r.admin1 !== r.name ? r.admin1 : undefined, r.country].filter(Boolean).join(", ").slice(0, 120),
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: r.timezone!,
    }))
}

/** "Prague" or "Prague, Czechia". */
export function placeLabel(place: Pick<Place, "name" | "region">) {
  return place.region ? `${place.name}, ${place.region}` : place.name
}
