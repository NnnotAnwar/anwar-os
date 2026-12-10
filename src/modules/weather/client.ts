import "server-only"
import { cacheLife } from "next/cache"
import { FORECAST_FIELDS, parseForecast, type Forecast } from "./lib/forecast"
import { parsePlaces, type Place } from "./lib/places"

// Open-Meteo (open-meteo.com): forecast and geocoding, free, no key. Fetched
// on the server only, so the browser never talks to it (src/core/csp.ts stays
// as it is). Cached with "use cache": a forecast is shared by everyone asking
// for the same spot and refreshed in the background every 15 minutes; a
// failed refresh keeps serving the last good one until it expires. A cold
// fetch gives up after TIMEOUT_MS, and callers show "unavailable" instead.

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search"
const TIMEOUT_MS = 4000
/** Days asked for: today, the strip's next days, and a spare for a forecast cached across midnight. */
const FORECAST_DAYS = 6

async function getJson(url: URL) {
  const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json" } })
  if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`)
  return res.json()
}

/** About a kilometre: enough for a forecast, and nearby requests share the cache. */
const round = (n: number) => Math.round(n * 100) / 100

async function cachedForecast(latitude: number, longitude: number, timezone: string): Promise<Forecast> {
  "use cache"
  cacheLife({ stale: 300, revalidate: 900, expire: 6 * 3600 })
  const url = new URL(FORECAST_URL)
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    timezone,
    forecast_days: String(FORECAST_DAYS),
    ...FORECAST_FIELDS,
  }).toString()
  // Thrown errors aren't cached: the next request tries again.
  return parseForecast(await getJson(url))
}

/** The forecast at `place`, in its own time zone; null when Open-Meteo is down, slow or odd. */
export async function forecastAt(place: Place): Promise<Forecast | null> {
  try {
    return await cachedForecast(round(place.latitude), round(place.longitude), place.timezone)
  } catch (error) {
    console.warn("weather: forecast unavailable:", error instanceof Error ? error.message : error)
    return null
  }
}

async function cachedSearch(query: string): Promise<Place[]> {
  "use cache"
  cacheLife("days")
  const url = new URL(GEOCODING_URL)
  url.search = new URLSearchParams({ name: query, count: "6", language: "en", format: "json" }).toString()
  return parsePlaces(await getJson(url))
}

/** Places matching `query` (a city name). Throws when the geocoder can't be reached. */
export async function searchPlaces(query: string): Promise<Place[]> {
  return cachedSearch(query.trim().toLowerCase())
}
