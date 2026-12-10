// Open-Meteo's forecast, parsed into what Today, the Weather page and osbot's
// morning brief show. Pure (no fetch, no clock): the client caches the parsed
// forecast, and the summaries are worked out at render time against "now".
import { z } from "zod"

/** Hourly chance (%) from which precipitation counts as likely. */
export const LIKELY_PERCENT = 50
/** Days after today in the strip. */
export const NEXT_DAYS = 4

export type Hour = {
  /** Local wall-clock time at the place, "YYYY-MM-DDTHH:mm". */
  time: string
  temp: number
  /** Precipitation probability, %; null when the model has none. */
  chance: number | null
  /** Precipitation, mm. */
  mm: number
  code: number
  /** Between sunrise and sunset (for the icon). */
  isDay: boolean
}

export type Day = {
  date: string
  high: number
  low: number
  code: number
  chance: number | null
}

export type Forecast = {
  /** The zone the times are in (the place's). */
  timezone: string
  /** When it was fetched (ISO): a page saved for offline says how old it is. */
  fetchedAt: string
  now: { time: string; temp: number; feels: number; code: number; isDay: boolean; wind: number }
  hours: Hour[]
  days: Day[]
}

const num = z.number().finite()
const nums = z.array(num.nullable())
const raw = z.object({
  timezone: z.string().min(1),
  current: z.object({
    time: z.string(),
    temperature_2m: num,
    apparent_temperature: num.nullish(),
    weather_code: num,
    is_day: num.nullish(),
    wind_speed_10m: num.nullish(),
  }),
  hourly: z.object({
    time: z.array(z.string()),
    temperature_2m: nums,
    precipitation_probability: nums.nullish(),
    precipitation: nums.nullish(),
    weather_code: nums,
    is_day: nums.nullish(),
  }),
  daily: z.object({
    time: z.array(z.string()),
    weather_code: nums,
    temperature_2m_max: nums,
    temperature_2m_min: nums,
    precipitation_probability_max: nums.nullish(),
  }),
})

/** The query string the parser expects (everything else is left out to keep the response small). */
export const FORECAST_FIELDS = {
  current: "temperature_2m,apparent_temperature,weather_code,is_day,wind_speed_10m",
  hourly: "temperature_2m,precipitation_probability,precipitation,weather_code,is_day",
  daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
} as const

/** Parses Open-Meteo's /v1/forecast JSON. Throws on a shape it doesn't know; hours or days with gaps are skipped. */
export function parseForecast(json: unknown, fetchedAt = new Date()): Forecast {
  const d = raw.parse(json)
  const c = d.current
  const hours: Hour[] = []
  d.hourly.time.forEach((time, i) => {
    const temp = d.hourly.temperature_2m[i]
    const code = d.hourly.weather_code[i]
    if (temp == null || code == null) return
    hours.push({
      time,
      temp,
      chance: d.hourly.precipitation_probability?.[i] ?? null,
      mm: d.hourly.precipitation?.[i] ?? 0,
      code,
      isDay: d.hourly.is_day?.[i] !== 0,
    })
  })
  const days: Day[] = []
  d.daily.time.forEach((date, i) => {
    const high = d.daily.temperature_2m_max[i]
    const low = d.daily.temperature_2m_min[i]
    const code = d.daily.weather_code[i]
    if (high == null || low == null || code == null) return
    days.push({ date, high, low, code, chance: d.daily.precipitation_probability_max?.[i] ?? null })
  })
  return {
    timezone: d.timezone,
    fetchedAt: fetchedAt.toISOString(),
    now: {
      time: c.time,
      temp: c.temperature_2m,
      feels: c.apparent_temperature ?? c.temperature_2m,
      code: c.weather_code,
      isDay: c.is_day !== 0,
      wind: c.wind_speed_10m ?? 0,
    },
    hours,
    days,
  }
}

// --- conditions (WMO weather codes) ---------------------------------------------------

export type Precip = "rain" | "snow" | "storm"
export type ConditionIcon = "sun" | "moon" | "cloud-sun" | "cloud-moon" | "cloud" | "fog" | "rain" | "snow" | "storm"
export type Condition = { label: string; icon: ConditionIcon; emoji: string; precip: Precip | null }

/** What a WMO code (Open-Meteo's weather_code) looks like. Unknown codes read as cloudy. */
export function condition(code: number, isDay = true): Condition {
  if (code === 0) return { label: "Clear", icon: isDay ? "sun" : "moon", emoji: isDay ? "☀️" : "🌙", precip: null }
  if (code === 1) return { label: "Mostly clear", icon: isDay ? "sun" : "moon", emoji: isDay ? "🌤" : "🌙", precip: null }
  if (code === 2) return { label: "Partly cloudy", icon: isDay ? "cloud-sun" : "cloud-moon", emoji: "⛅", precip: null }
  if (code === 3) return { label: "Overcast", icon: "cloud", emoji: "☁️", precip: null }
  if (code === 45 || code === 48) return { label: "Fog", icon: "fog", emoji: "🌫", precip: null }
  if (code >= 51 && code <= 55) return { label: "Drizzle", icon: "rain", emoji: "🌦", precip: "rain" }
  if (code === 56 || code === 57) return { label: "Freezing drizzle", icon: "rain", emoji: "🌧", precip: "rain" }
  if (code >= 61 && code <= 65) return { label: code === 65 ? "Heavy rain" : "Rain", icon: "rain", emoji: "🌧", precip: "rain" }
  if (code === 66 || code === 67) return { label: "Freezing rain", icon: "rain", emoji: "🌧", precip: "rain" }
  if (code >= 71 && code <= 77) return { label: code === 75 ? "Heavy snow" : "Snow", icon: "snow", emoji: "🌨", precip: "snow" }
  if (code >= 80 && code <= 82) return { label: "Showers", icon: "rain", emoji: "🌦", precip: "rain" }
  if (code === 85 || code === 86) return { label: "Snow showers", icon: "snow", emoji: "🌨", precip: "snow" }
  if (code >= 95 && code <= 99) return { label: "Thunderstorm", icon: "storm", emoji: "⛈", precip: "storm" }
  return { label: "Cloudy", icon: "cloud", emoji: "☁️", precip: null }
}

/** "8°", "−2°", never "-0°". */
export function degrees(t: number) {
  const n = Math.round(t)
  return `${n < 0 ? "−" : ""}${Math.abs(n)}°`
}

// --- today -----------------------------------------------------------------------------

/** The place's local "YYYY-MM-DDTHH:mm" at `now`. */
export function localTime(now: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

/** A wet spell today: when it starts (or that it's on now) and when it stops. */
export type Spell = {
  kind: Precip
  /** "HH:mm" of the first likely hour. */
  from: string
  /** "HH:mm" when it's no longer likely; null when it lasts until midnight. */
  until: string | null
  /** Already likely this hour. */
  now: boolean
}

function likely(h: Hour) {
  return (h.chance ?? 0) >= LIKELY_PERCENT
}

/**
 * The first likely rain, snow or storm between this hour and midnight
 * (`nowLocal` is the place's "YYYY-MM-DDTHH:mm"); null for a dry rest of the day.
 */
export function spellToday(hours: readonly Hour[], nowLocal: string): Spell | null {
  const date = nowLocal.slice(0, 10)
  const thisHour = `${nowLocal.slice(0, 13)}:00`
  const rest = hours.filter((h) => h.time.slice(0, 10) === date && h.time >= thisHour)
  const start = rest.findIndex(likely)
  if (start === -1) return null
  const first = rest[start]!
  const end = rest.findIndex((h, i) => i > start && !likely(h))
  const wet = rest.slice(start, end === -1 ? undefined : end)
  // Storms beat snow beat rain: the strongest kind in the spell names it.
  const kinds = wet.map((h) => condition(h.code).precip ?? "rain")
  const kind: Precip = kinds.includes("storm") ? "storm" : kinds.includes("snow") ? "snow" : "rain"
  return {
    kind,
    from: first.time.slice(11, 16),
    until: end === -1 ? null : rest[end]!.time.slice(11, 16),
    now: first.time === thisHour,
  }
}

const NOUN: Record<Precip, string> = { rain: "Rain", snow: "Snow", storm: "Storms" }
const ADVICE: Record<Precip, string> = { rain: "take an umbrella", snow: "dress warm", storm: "take an umbrella" }

/** Today's line: "Rain from 15:00, take an umbrella". */
export function spellLine(spell: Spell) {
  return `${spellPhrase(spell, NOUN[spell.kind])}, ${ADVICE[spell.kind]}`
}

/** The brief's lower-case tail: "rain from 15:00". */
export function spellShort(spell: Spell) {
  return spellPhrase(spell, NOUN[spell.kind].toLowerCase())
}

function spellPhrase(spell: Spell, noun: string) {
  if (!spell.now) return `${noun} from ${spell.from}`
  return spell.until ? `${noun} until ${spell.until}` : `${noun} for the rest of the day`
}

/** What every view needs from a forecast at `now`; null when the cached forecast no longer covers today. */
export type WeatherToday = {
  timezone: string
  fetchedAt: string
  now: Forecast["now"] & { condition: Condition }
  today: Day & { condition: Condition }
  spell: Spell | null
  /** Today's remaining hours, from this one. */
  hours: Hour[]
  next: (Day & { condition: Condition })[]
}

export function weatherToday(forecast: Forecast, now: Date): WeatherToday | null {
  const nowLocal = localTime(now, forecast.timezone)
  const date = nowLocal.slice(0, 10)
  const index = forecast.days.findIndex((d) => d.date === date)
  if (index === -1) return null
  const today = forecast.days[index]!
  const thisHour = `${nowLocal.slice(0, 13)}:00`
  return {
    timezone: forecast.timezone,
    fetchedAt: forecast.fetchedAt,
    now: { ...forecast.now, condition: condition(forecast.now.code, forecast.now.isDay) },
    today: { ...today, condition: condition(today.code) },
    spell: spellToday(forecast.hours, nowLocal),
    hours: forecast.hours.filter((h) => h.time.slice(0, 10) === date && h.time >= thisHour),
    next: forecast.days.slice(index + 1, index + 1 + NEXT_DAYS).map((d) => ({ ...d, condition: condition(d.code) })),
  }
}

/** What osbot's morning brief gets; the bot renders "🌧 8° / 3°, rain from 15:00". */
export type BriefWeather = {
  place: string
  emoji: string
  /** Today's high and low, whole degrees (°C). */
  high: number
  low: number
  /** "rain from 15:00", or null for a dry day. */
  spell: string | null
}

export function briefWeather(w: WeatherToday, place: string): BriefWeather {
  // A wet spell shows its own sky (a dry morning in a rainy day's code would read 🌧 anyway).
  const emoji = w.spell ? condition(w.spell.kind === "snow" ? 71 : w.spell.kind === "storm" ? 95 : 61).emoji : w.today.condition.emoji
  return {
    place,
    emoji,
    high: Math.round(w.today.high) || 0,
    low: Math.round(w.today.low) || 0,
    spell: w.spell ? spellShort(w.spell) : null,
  }
}
