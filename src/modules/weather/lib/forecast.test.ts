import { describe, expect, it } from "vitest"
import {
  briefWeather,
  condition,
  degrees,
  localTime,
  parseForecast,
  spellLine,
  spellShort,
  spellToday,
  weatherToday,
  type Hour,
} from "./forecast"

// A trimmed Open-Meteo response (Prague, 10 Dec 2026), the shape the client asks for.
function response(over: { chances?: (number | null)[]; codes?: number[] } = {}) {
  const times = Array.from({ length: 30 }, (_, i) => {
    const day = i < 24 ? "2026-12-10" : "2026-12-11"
    return `${day}T${String(i % 24).padStart(2, "0")}:00`
  })
  const chances = over.chances ?? times.map((_, i) => (i >= 15 && i <= 19 ? 80 : 10))
  const codes = over.codes ?? times.map((_, i) => (i >= 15 && i <= 19 ? 61 : 3))
  return {
    latitude: 50.08,
    longitude: 14.42,
    timezone: "Europe/Prague",
    current: { time: "2026-12-10T08:45", interval: 900, temperature_2m: 4.6, apparent_temperature: 1.2, weather_code: 3, is_day: 1, wind_speed_10m: 12.5 },
    hourly: {
      time: times,
      temperature_2m: times.map((_, i) => 3 + (i % 24) / 4),
      precipitation_probability: chances,
      precipitation: times.map((_, i) => (chances[i]! >= 50 ? 0.4 : 0)),
      weather_code: codes,
      is_day: times.map((_, i) => (i % 24 >= 8 && i % 24 < 16 ? 1 : 0)),
    },
    daily: {
      time: ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15"],
      weather_code: [61, 80, 71, 85, 0, 95],
      temperature_2m_max: [7.6, 7.6, 2.6, 2.7, 1.2, 4],
      temperature_2m_min: [2.6, 1.3, 1.2, 0.4, -0.4, -3.6],
      precipitation_probability_max: [100, 100, 53, 86, 50, 40],
    },
  }
}

const hours = (chances: (number | null)[], codes?: number[]): Hour[] =>
  chances.map((chance, i) => ({ time: `2026-12-10T${String(i).padStart(2, "0")}:00`, temp: 5, chance, mm: 0, code: codes?.[i] ?? 3, isDay: true }))

describe("parseForecast", () => {
  it("reads now, the hours and the days", () => {
    const f = parseForecast(response())
    expect(f.timezone).toBe("Europe/Prague")
    expect(f.now).toEqual({ time: "2026-12-10T08:45", temp: 4.6, feels: 1.2, code: 3, isDay: true, wind: 12.5 })
    expect(f.hours).toHaveLength(30)
    expect(f.hours[15]).toEqual({ time: "2026-12-10T15:00", temp: 6.75, chance: 80, mm: 0.4, code: 61, isDay: true })
    expect(f.days[0]).toEqual({ date: "2026-12-10", high: 7.6, low: 2.6, code: 61, chance: 100 })
  })

  it("skips hours and days with gaps, and keeps a missing chance as null", () => {
    const json = response({ chances: Array.from({ length: 30 }, () => null) })
    json.hourly.temperature_2m[2] = null as unknown as number
    json.daily.temperature_2m_max[5] = null as unknown as number
    const f = parseForecast(json)
    expect(f.hours).toHaveLength(29)
    expect(f.hours[0]!.chance).toBeNull()
    expect(f.days).toHaveLength(5)
  })

  it("fills optional current fields", () => {
    const json = response()
    const current = { time: "2026-12-10T08:45", temperature_2m: -0.2, weather_code: 0 }
    expect(parseForecast({ ...json, current }).now).toEqual({ time: "2026-12-10T08:45", temp: -0.2, feels: -0.2, code: 0, isDay: true, wind: 0 })
  })

  it("refuses an error body or a different shape", () => {
    expect(() => parseForecast({ error: true, reason: "Latitude must be in range" })).toThrow()
    expect(() => parseForecast(null)).toThrow()
  })
})

describe("condition", () => {
  it("maps WMO codes", () => {
    expect(condition(0)).toMatchObject({ label: "Clear", icon: "sun", precip: null })
    expect(condition(0, false)).toMatchObject({ icon: "moon", emoji: "🌙" })
    expect(condition(2, false).icon).toBe("cloud-moon")
    expect(condition(45).icon).toBe("fog")
    expect(condition(53).precip).toBe("rain")
    expect(condition(81)).toMatchObject({ label: "Showers", precip: "rain" })
    expect(condition(73)).toMatchObject({ label: "Snow", precip: "snow" })
    expect(condition(86).precip).toBe("snow")
    expect(condition(99)).toMatchObject({ label: "Thunderstorm", precip: "storm" })
    expect(condition(42)).toMatchObject({ label: "Cloudy", precip: null })
  })
})

describe("degrees", () => {
  it("rounds, uses a real minus and never shows −0", () => {
    expect(degrees(7.6)).toBe("8°")
    expect(degrees(-3.6)).toBe("−4°")
    expect(degrees(-0.4)).toBe("0°")
  })
})

describe("localTime", () => {
  it("is the place's wall clock", () => {
    expect(localTime(new Date("2026-12-10T07:30:00Z"), "Europe/Prague")).toBe("2026-12-10T08:30")
    expect(localTime(new Date("2026-07-01T22:05:00Z"), "Europe/Prague")).toBe("2026-07-02T00:05")
  })
})

describe("spellToday and its lines", () => {
  const afternoon = hours([...Array(15).fill(10), 60, 80, 80, 30, ...Array(5).fill(10)])

  it("says when rain starts later today", () => {
    const spell = spellToday(afternoon, "2026-12-10T08:30")
    expect(spell).toEqual({ kind: "rain", from: "15:00", until: "18:00", now: false })
    expect(spellLine(spell!)).toBe("Rain from 15:00, take an umbrella")
    expect(spellShort(spell!)).toBe("rain from 15:00")
  })

  it("says until when, once it's raining", () => {
    const spell = spellToday(afternoon, "2026-12-10T16:10")
    expect(spell).toEqual({ kind: "rain", from: "16:00", until: "18:00", now: true })
    expect(spellLine(spell!)).toBe("Rain until 18:00, take an umbrella")
  })

  it("lasts the rest of the day when it never stops before midnight", () => {
    const spell = spellToday(hours([...Array(20).fill(0), 90, 90, 90, 90]), "2026-12-10T21:00")
    expect(spell).toMatchObject({ until: null, now: true })
    expect(spellLine(spell!)).toBe("Rain for the rest of the day, take an umbrella")
  })

  it("ignores rain that's over, tomorrow's hours, and unlikely or unknown chances", () => {
    expect(spellToday(afternoon, "2026-12-10T19:00")).toBeNull()
    expect(spellToday(hours([...Array(23).fill(49), null]), "2026-12-10T00:00")).toBeNull()
    const f = parseForecast(response({ chances: [...Array(24).fill(0), ...Array(6).fill(100)] }))
    expect(spellToday(f.hours, "2026-12-10T08:00")).toBeNull()
  })

  it("names snow and storms", () => {
    const snow = spellToday(hours([0, 70, 70, 0], [3, 71, 73, 3]), "2026-12-10T00:00")
    expect(spellLine(snow!)).toBe("Snow from 01:00, dress warm")
    const storm = spellToday(hours([0, 70, 70, 0], [3, 61, 95, 3]), "2026-12-10T00:00")
    expect(spellShort(storm!)).toBe("storms from 01:00")
  })
})

describe("weatherToday", () => {
  it("picks today by the place's date and lists the next days", () => {
    const w = weatherToday(parseForecast(response()), new Date("2026-12-10T07:30:00Z"))!
    expect(w.today).toMatchObject({ date: "2026-12-10", high: 7.6, low: 2.6 })
    expect(w.now.condition.label).toBe("Overcast")
    expect(w.spell).toMatchObject({ from: "15:00", until: "20:00" })
    expect(w.hours[0]!.time).toBe("2026-12-10T08:00")
    expect(w.hours.at(-1)!.time).toBe("2026-12-10T23:00")
    expect(w.next.map((d) => d.date)).toEqual(["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"])
  })

  it("is null when a cached forecast no longer covers today", () => {
    expect(weatherToday(parseForecast(response()), new Date("2026-12-20T07:30:00Z"))).toBeNull()
  })

  it("gives the brief its line parts", () => {
    const w = weatherToday(parseForecast(response()), new Date("2026-12-10T07:00:00Z"))!
    expect(briefWeather(w, "Prague")).toEqual({ place: "Prague", emoji: "🌧", high: 8, low: 3, spell: "rain from 15:00" })
    const dry = weatherToday(parseForecast(response({ chances: Array(30).fill(0) })), new Date("2026-12-10T07:00:00Z"))!
    expect(briefWeather({ ...dry, today: { ...dry.today, low: -0.3 } }, "Prague")).toMatchObject({ emoji: "🌧", low: 0, spell: null })
  })
})
