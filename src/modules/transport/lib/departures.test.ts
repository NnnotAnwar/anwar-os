import { describe, expect, it } from "vitest"
import type { Departure } from "./board"
import { botLine, delayLabel, fromMinutes, inWindow, minuteOfDay, minutesUntil, toMinutes, upcoming, whenLabel, whenPhrase } from "./departures"
import { badgeColors } from "./modes"

const now = new Date("2026-12-22T07:00:00Z") // 08:00 in Prague
const tz = "Europe/Prague"

const dep = (minutes: number, over: Partial<Departure> = {}): Departure => {
  const at = new Date(now.getTime() + minutes * 60_000).toISOString()
  return { line: "22", mode: "tram", headsign: "Bílá Hora", stopId: "U1Z1P", platform: "A", at, scheduled: at, delay: null, wheelchair: true, airCon: null, night: false, trip: `t${minutes}`, ...over }
}

describe("minutes and labels", () => {
  it("counts whole minutes, never below zero", () => {
    expect(minutesUntil(dep(4.9).at, now)).toBe(4)
    expect(minutesUntil(dep(-0.4).at, now)).toBe(0)
  })

  it("says now, N min, or the clock an hour or more ahead", () => {
    expect(whenLabel(dep(0.5).at, now, tz)).toBe("now")
    expect(whenLabel(dep(4).at, now, tz)).toBe("4 min")
    expect(whenLabel(dep(59).at, now, tz)).toBe("59 min")
    expect(whenLabel(dep(65).at, now, tz)).toBe("09:05")
    expect(whenPhrase(dep(4).at, now, tz)).toBe("in 4 min")
    expect(whenPhrase(dep(65).at, now, tz)).toBe("at 09:05")
  })

  it("labels delays with a real minus for early", () => {
    expect(delayLabel(null)).toBeNull()
    expect(delayLabel(0)).toBeNull()
    expect(delayLabel(3)).toBe("+3")
    expect(delayLabel(-1)).toBe("−1")
  })

  it("writes osbot's line", () => {
    expect(botLine(dep(4, { delay: 1 }), now, tz)).toBe("🚋 22 Bílá Hora · 4 min (+1)")
    expect(botLine(dep(2, { line: "B", mode: "metro", headsign: "Zličín" }), now, tz)).toBe("🚇 B Zličín · 2 min")
  })
})

describe("upcoming", () => {
  it("drops what left more than half a minute ago, sorts and limits", () => {
    const list = [dep(5), dep(-2), dep(-0.2), dep(1), dep(9)]
    expect(upcoming(list, now, { limit: 3 }).map((d) => d.trip)).toEqual(["t-0.2", "t1", "t5"])
  })

  it("keeps only the chosen lines, whatever the case", () => {
    const list = [dep(1), dep(2, { line: "12", trip: "a" }), dep(3, { line: "S7", trip: "b" })]
    expect(upcoming(list, now, { lines: ["12", "s7"] }).map((d) => d.line)).toEqual(["12", "S7"])
  })
})

describe("time windows", () => {
  it("is always on without a window", () => {
    expect(inWindow({ showFrom: null, showUntil: null }, 0)).toBe(true)
  })

  it("covers from up to (not including) until", () => {
    const w = { showFrom: toMinutes("06:00"), showUntil: toMinutes("10:00") }
    expect(inWindow(w, toMinutes("05:59"))).toBe(false)
    expect(inWindow(w, toMinutes("06:00"))).toBe(true)
    expect(inWindow(w, toMinutes("09:59"))).toBe(true)
    expect(inWindow(w, toMinutes("10:00"))).toBe(false)
  })

  it("wraps past midnight", () => {
    const w = { showFrom: toMinutes("22:00"), showUntil: toMinutes("02:00") }
    expect(inWindow(w, toMinutes("23:30"))).toBe(true)
    expect(inWindow(w, toMinutes("01:00"))).toBe(true)
    expect(inWindow(w, toMinutes("12:00"))).toBe(false)
  })

  it("reads the owner's clock", () => {
    expect(minuteOfDay(now, tz)).toBe(8 * 60)
    expect(minuteOfDay(now, "UTC")).toBe(7 * 60)
    expect(fromMinutes(toMinutes("06:05"))).toBe("06:05")
  })
})

describe("badge colours", () => {
  it("follows PID: metro by line, night lines dark", () => {
    expect(badgeColors("metro", "a")).toContain("#00a562")
    expect(badgeColors("metro", "B")).toContain("text-[#1a1a1a]")
    expect(badgeColors("tram", "97", true)).toContain("#111827")
    expect(badgeColors("bus", "137")).toContain("#007da8")
  })
})
