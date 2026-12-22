// Open-Meteo's short-range data for osbot's rain and air alerts, parsed. Pure
// (no fetch, no clock): client.ts fetches and caches, alerts.ts decides.
//
// - The 15-minute forecast (`minutely_15`): native in Central Europe (DWD
//   ICON-D2 / AROME) and North America, interpolated from hourly data
//   elsewhere. precipitation, rain and snowfall are each the sum of the
//   *preceding* 15 minutes, so the slot stamped 17:00 is 16:45–17:00.
// - The Air Quality API's hourly European AQI.
import { z } from "zod"

/** Slots before now (2½ hours: enough to tell a fresh start from rain that's already on) and after (6 hours). */
export const PAST_SLOTS = 10
export const AHEAD_SLOTS = 24

/** The query string parseNowcast expects. */
export const NOWCAST_FIELDS = {
  minutely_15: "precipitation,rain,snowfall,weather_code,temperature_2m",
  past_minutely_15: String(PAST_SLOTS),
  forecast_minutely_15: String(AHEAD_SLOTS),
} as const

/** The query string parseAir expects: this hour (and the one before) and the next few. */
export const AIR_FIELDS = { hourly: "european_aqi", past_hours: "1", forecast_hours: "8" } as const

export type Slot = {
  /** The slot's end, local wall-clock time at the place, "YYYY-MM-DDTHH:mm". */
  time: string
  /** Precipitation of the 15 minutes before `time` (rain, showers and snow as water), mm. */
  mm: number
  /** Of which rain and showers, mm. */
  rain: number
  /** Snowfall, cm. */
  snow: number
  code: number
  temp: number | null
}

export type Nowcast = { timezone: string; fetchedAt: string; slots: Slot[] }

export type AirHour = { time: string; aqi: number }
export type Air = { timezone: string; fetchedAt: string; hours: AirHour[] }

const num = z.number().finite()
const nums = z.array(num.nullable())

const rawNowcast = z.object({
  timezone: z.string().min(1),
  minutely_15: z.object({
    time: z.array(z.string()),
    precipitation: nums,
    rain: nums.nullish(),
    snowfall: nums.nullish(),
    weather_code: nums.nullish(),
    temperature_2m: nums.nullish(),
  }),
})

/** Parses /v1/forecast with NOWCAST_FIELDS. Throws on a shape it doesn't know; slots without precipitation are skipped. */
export function parseNowcast(json: unknown, fetchedAt = new Date()): Nowcast {
  const d = rawNowcast.parse(json)
  const m = d.minutely_15
  const slots: Slot[] = []
  m.time.forEach((time, i) => {
    const mm = m.precipitation[i]
    if (mm == null) return
    slots.push({
      time,
      mm,
      rain: m.rain?.[i] ?? mm,
      snow: m.snowfall?.[i] ?? 0,
      code: m.weather_code?.[i] ?? 0,
      temp: m.temperature_2m?.[i] ?? null,
    })
  })
  return { timezone: d.timezone, fetchedAt: fetchedAt.toISOString(), slots }
}

const rawAir = z.object({
  timezone: z.string().min(1),
  hourly: z.object({ time: z.array(z.string()), european_aqi: nums }),
})

/** Parses the Air Quality API's answer to AIR_FIELDS. Hours without a value are skipped. */
export function parseAir(json: unknown, fetchedAt = new Date()): Air {
  const d = rawAir.parse(json)
  const hours: AirHour[] = []
  d.hourly.time.forEach((time, i) => {
    const aqi = d.hourly.european_aqi[i]
    if (aqi != null) hours.push({ time, aqi })
  })
  return { timezone: d.timezone, fetchedAt: fetchedAt.toISOString(), hours }
}
