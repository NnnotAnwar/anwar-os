import { describe, expect, it } from "vitest"
import {
  airBand,
  airText,
  episodeKey,
  episodeKeys,
  episodeText,
  intensityOf,
  isWet,
  leadPhrase,
  localOf,
  minutesOf,
  upcomingBadAir,
  upcomingEpisode,
  type Episode,
} from "./alerts"
import { parseAir, parseNowcast, type Slot } from "./nowcast"

// 15-minute slots on 22 Dec 2026 in Prague, stamped at their end (Open-Meteo:
// "preceding 15 minutes sum"), from 13:45 to 22:00. `wet` maps a stamp to mm.
function slots(wet: Record<string, number> = {}, over: Partial<Record<string, Partial<Slot>>> = {}): Slot[] {
  const out: Slot[] = []
  for (let m = minutesOf("2026-12-22T13:45"); m <= minutesOf("2026-12-22T22:00"); m += 15) {
    const time = localOf(m)
    const hhmm = time.slice(11)
    const mm = wet[hhmm] ?? 0
    out.push({ time, mm, rain: mm, snow: 0, code: mm > 0 ? 61 : 3, temp: 12.4, ...over[hhmm] })
  }
  return out
}

const NOW = "2026-12-22T16:10"

describe("isWet", () => {
  it("needs an amount, not just a rain code; a storm code is enough", () => {
    const base: Slot = { time: "2026-12-22T16:00", mm: 0, rain: 0, snow: 0, code: 61, temp: 3 }
    expect(isWet(base)).toBe(false)
    expect(isWet({ ...base, mm: 0.1 })).toBe(false)
    expect(isWet({ ...base, mm: 0.2 })).toBe(true)
    expect(isWet({ ...base, snow: 0.2 })).toBe(true)
    expect(isWet({ ...base, code: 95 })).toBe(true)
  })
})

describe("upcomingEpisode", () => {
  it("finds rain starting within the lead after a dry spell, with its end, amount and temperature", () => {
    // Wet 16:45–18:00 (slots stamped 17:00 … 18:00).
    const e = upcomingEpisode(slots({ "17:00": 0.3, "17:15": 0.5, "17:30": 0.4, "17:45": 0.5, "18:00": 0.3 }), "2026-12-22T16:15")
    expect(e).toEqual({
      kind: "rain",
      start: "2026-12-22T16:45",
      end: "2026-12-22T18:00",
      openEnded: false,
      lead: 30,
      mm: 2,
      snowCm: 0,
      intensity: "light",
      temp: 12.4,
    })
    expect(episodeText(e!)).toEqual({ emoji: "🌧", title: "Light rain in ~30 min", detail: "16:45–18:00, up to 2 mm · 12°" })
  })

  it("says nothing for rain further off than the lead, or none at all", () => {
    expect(upcomingEpisode(slots({ "17:15": 0.5 }), NOW)).toBeNull() // starts 17:00: 50 min away
    expect(upcomingEpisode(slots(), NOW)).toBeNull()
    expect(upcomingEpisode(slots({ "17:00": 0.1 }), NOW)).toBeNull() // drizzle under the threshold
  })

  it("says nothing when it is already raining, or rained within two hours (same episode)", () => {
    expect(upcomingEpisode(slots({ "15:00": 0.4, "16:45": 0.5 }), NOW)).toBeNull()
    expect(upcomingEpisode(slots({ "16:00": 0.5, "16:15": 0.5, "16:30": 0.5 }), NOW)).toBeNull()
  })

  it("does alert after two dry hours", () => {
    const e = upcomingEpisode(slots({ "14:15": 0.5, "16:30": 0.5 }), NOW)
    expect(e?.start).toBe("2026-12-22T16:15")
  })

  it("has just begun: starting now", () => {
    const e = upcomingEpisode(slots({ "16:15": 0.4, "16:30": 0.4 }), NOW)
    expect(e?.lead).toBe(-10)
    expect(episodeText(e!).title).toBe("Light rain starting now")
  })

  it("runs across short dry gaps, ends at a two-hour one", () => {
    const e = upcomingEpisode(slots({ "16:45": 0.4, "17:45": 0.4, "20:30": 3 }), NOW)
    expect(e?.end).toBe("2026-12-22T17:45")
    expect(e?.mm).toBeCloseTo(0.8)
    expect(episodeText(e!).detail).toBe("16:30–17:45, up to 0.8 mm · 12°")
  })

  it("is open-ended when it rains to the end of the data", () => {
    const wet = Object.fromEntries(["16:45", "17:00", "21:45", "22:00"].map((t) => [t, 0.5]))
    for (let m = minutesOf("2026-12-22T17:00"); m <= minutesOf("2026-12-22T22:00"); m += 15) wet[localOf(m).slice(11)] = 0.5
    const e = upcomingEpisode(slots(wet), NOW)
    expect(e?.openEnded).toBe(true)
    expect(episodeText(e!).detail).toMatch(/^from 16:30, up to \d+ mm · 12°$/)
  })

  it("names snow and storms, and the storm's rain intensity", () => {
    const snow = upcomingEpisode(
      slots({ "16:45": 0.3, "17:00": 0.4 }, { "16:45": { rain: 0, snow: 0.6, code: 73, temp: -1.6 }, "17:00": { rain: 0, snow: 0.7, code: 73 } }),
      NOW,
    )
    expect(snow?.kind).toBe("snow")
    expect(episodeText(snow!)).toEqual({ emoji: "❄️", title: "Moderate snow in ~20 min", detail: "16:30–17:00, up to 1 cm · −2°" })

    const storm = upcomingEpisode(slots({ "16:45": 2.5, "17:00": 1 }, { "16:45": { code: 95 } }), NOW)
    expect(storm?.kind).toBe("storm")
    expect(episodeText(storm!)).toEqual({ emoji: "⛈", title: "Thunderstorm in ~20 min", detail: "16:30–17:00, heavy rain, up to 4 mm · 12°" })
  })

  it("works from a parsed Open-Meteo answer", () => {
    const times = ["2026-12-22T16:00", "2026-12-22T16:15", "2026-12-22T16:30", "2026-12-22T16:45", "2026-12-22T17:00"]
    const nowcast = parseNowcast({
      timezone: "Europe/Prague",
      minutely_15: {
        time: times,
        precipitation: [0, 0, null, 0.6, 1.2],
        rain: [0, 0, null, 0.6, 1.2],
        snowfall: [0, 0, null, 0, 0],
        weather_code: [3, 3, null, 61, 63],
        temperature_2m: [8.1, 8, null, 7.4, 7],
      },
    })
    expect(nowcast.slots).toHaveLength(4)
    const e = upcomingEpisode(nowcast.slots, "2026-12-22T16:05")
    expect(episodeText(e!)).toEqual({ emoji: "🌧", title: "Moderate rain in ~25 min", detail: "from 16:30, up to 2 mm · 7°" })
  })
})

describe("wording", () => {
  it("rounds the lead to 5 minutes", () => {
    expect([-10, 0, 5, 7, 29, 31, 44].map(leadPhrase)).toEqual(["starting now", "starting now", "starting now", "in ~5 min", "in ~30 min", "in ~30 min", "in ~45 min"])
  })

  it("bands intensity per hour", () => {
    expect([1, 2.5, 7.6].map((mm) => intensityOf("rain", mm, 0))).toEqual(["light", "moderate", "heavy"])
    expect([0.4, 1, 4].map((cm) => intensityOf("snow", 0, cm))).toEqual(["light", "moderate", "heavy"])
  })

  it("never says up to 0.0 mm", () => {
    const e: Episode = { kind: "storm", start: "2026-12-22T16:45", end: "2026-12-22T17:00", openEnded: false, lead: 30, mm: 0.02, snowCm: 0, intensity: "light", temp: null }
    expect(episodeText(e).detail).toBe("16:45–17:00, light rain, up to 0.1 mm")
  })
})

describe("episode keys", () => {
  it("is the start, and a moved start within two hours is the same episode", () => {
    const keys = episodeKeys({ start: "2026-12-22T16:45" })
    expect(episodeKey({ start: "2026-12-22T16:45" })).toBe("2026-12-22T16:45")
    expect(keys).toHaveLength(17)
    expect(keys[0]).toBe("2026-12-22T14:45")
    expect(keys.at(-1)).toBe("2026-12-22T18:45")
    expect(episodeKeys({ start: "2026-12-22T23:30" }).at(-1)).toBe("2026-12-23T01:30")
  })
})

describe("air", () => {
  const air = (values: number[], from = "2026-12-22T15:00") =>
    values.map((aqi, i) => ({ time: localOf(minutesOf(from) + i * 60), aqi }))

  it("bands the European AQI", () => {
    expect([10, 30, 50, 60, 85, 120].map(airBand)).toEqual(["good", "fair", "moderate", "poor", "very poor", "extremely poor"])
  })

  it("announces poor air within two hours, with the worst of the stretch", () => {
    const a = upcomingBadAir(air([50, 52, 55, 66, 85, 70, 40]), "2026-12-22T16:20")
    expect(a).toEqual({ from: "2026-12-22T18:00", now: false, peak: 85, band: "very poor" })
    expect(airText(a!)).toEqual({ emoji: "😷", title: "Air is getting bad", detail: "AQI 85 (very poor) from 18:00" })
  })

  it("says now when this hour is poor", () => {
    const a = upcomingBadAir(air([50, 72, 64]), "2026-12-22T16:20")
    expect(airText(a!)).toEqual({ emoji: "😷", title: "Air is bad", detail: "AQI 72 (poor) now" })
  })

  it("says nothing for moderate air or poor air later than two hours", () => {
    expect(upcomingBadAir(air([50, 52, 55, 59, 59]), "2026-12-22T16:20")).toBeNull()
    expect(upcomingBadAir(air([50, 52, 55, 58, 61]), "2026-12-22T16:20")).toBeNull()
  })

  it("parses the Air Quality API", () => {
    const parsed = parseAir({ timezone: "Europe/Prague", hourly: { time: ["2026-12-22T16:00", "2026-12-22T17:00"], european_aqi: [null, 61] } })
    expect(parsed.hours).toEqual([{ time: "2026-12-22T17:00", aqi: 61 }])
    expect(() => parseAir({ hourly: {} })).toThrow()
  })
})
