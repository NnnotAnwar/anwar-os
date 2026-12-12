import { describe, expect, it } from "vitest"
import { daysBefore, parseExport, parseSpan, platformParts, summarize, systemLabel, type ShiftellaRow } from "./shiftella"

const row = (over: Partial<ShiftellaRow>): ShiftellaRow => ({
  day: "2026-12-12",
  platform: "android",
  app_version: "1.15.0",
  os: "Android 16",
  country: "CZ",
  signed_in: true,
  devices: 1,
  opens: 1,
  ...over,
})

describe("systemLabel", () => {
  it("names iPhone and iPad as iOS, and folds desktop versions", () => {
    expect(systemLabel("iPhone OS 18")).toBe("iOS 18")
    expect(systemLabel("CPU OS 17")).toBe("iOS 17")
    expect(systemLabel("Mac OS X 10")).toBe("macOS")
    expect(systemLabel("Windows NT 10.0")).toBe("Windows")
    expect(systemLabel("Android 16")).toBe("Android 16")
    expect(systemLabel(null)).toBeNull()
  })
})

describe("daysBefore", () => {
  it("crosses months and years", () => {
    expect(daysBefore("2026-03-01", 1)).toBe("2026-02-28")
    expect(daysBefore("2027-01-01", 1)).toBe("2026-12-31")
    expect(daysBefore("2026-12-12", 0)).toBe("2026-12-12")
  })
})

describe("parseSpan", () => {
  it("takes the offered spans and falls back to 14", () => {
    expect(parseSpan("30")).toBe(30)
    expect(parseSpan("15")).toBe(14)
    expect(parseSpan(undefined)).toBe(14)
  })
})

describe("parseExport", () => {
  it("reads the agreed shape and rejects anything else", () => {
    expect(parseExport({ generated_at: "x", from: "a", to: "b", rows: [row({})] })).toHaveLength(1)
    expect(() => parseExport({ rows: [{ ...row({}), platform: "symbian" }] })).toThrow()
    expect(() => parseExport({ rows: [{ ...row({}), devices: -1 }] })).toThrow()
    expect(() => parseExport(null)).toThrow()
  })

  it("drops fields it doesn't know, such as a stray visitor id", () => {
    const [r] = parseExport({ rows: [{ ...row({}), visitor: "abc" }] })
    expect(r).not.toHaveProperty("visitor")
  })
})

describe("summarize", () => {
  const rows = [
    row({ devices: 3, opens: 7 }),
    row({ platform: "ios", os: "iPhone OS 18", app_version: "1.9.2", country: "SK", signed_in: false, devices: 1, opens: 1 }),
    row({ platform: "web", os: "Windows NT 10.0", app_version: "1.15.0", devices: 2, opens: 2 }),
    row({ day: "2026-12-10", app_version: "1.16.0", devices: 2, opens: 4 }),
    row({ day: "2026-11-01", devices: 50, opens: 50 }), // outside a 14-day period
  ]
  const s = summarize(rows, "2026-12-12", 14)

  it("fills every day of the period, oldest first", () => {
    expect(s.days).toHaveLength(14)
    expect(s.days[0]!.day).toBe("2026-11-29")
    expect(s.days.at(-1)!.day).toBe("2026-12-12")
    expect(s.days.find((d) => d.day === "2026-12-11")!.devices).toBe(0)
  })

  it("counts devices and opens weighted by the groups", () => {
    expect(s.today.devices).toBe(6)
    expect(s.today.opens).toBe(10)
    expect(s.today.byPlatform).toEqual({ android: 3, ios: 1, web: 2 })
    expect(s.deviceDays).toBe(8)
    expect(s.opens).toBe(14)
    expect(s.avgPerDay).toBeCloseTo(8 / 14)
    expect(s.opensPerDevice).toBeCloseTo(14 / 8)
    expect(s.signedInShare).toBeCloseTo(7 / 8)
  })

  it("ranks countries, systems and app versions (mobile only, newest first)", () => {
    expect(s.countries).toEqual([
      { key: "CZ", devices: 7 },
      { key: "SK", devices: 1 },
    ])
    expect(s.systems[0]).toEqual({ key: "Android 16", devices: 5 })
    expect(s.systems.map((c) => c.key)).toContain("iOS 18")
    expect(s.versions.map((v) => v.key)).toEqual(["1.16.0", "1.15.0", "1.9.2"])
    expect(s.versions.find((v) => v.key === "1.15.0")!.devices).toBe(3) // web's 2 left out
  })

  it("is all zeros with no rows", () => {
    const empty = summarize([], "2026-12-12", 7)
    expect(empty.deviceDays).toBe(0)
    expect(empty.signedInShare).toBe(0)
    expect(empty.opensPerDevice).toBe(0)
  })
})

describe("platformParts", () => {
  it("keeps the order and leaves out zeros", () => {
    expect(platformParts({ android: 2, ios: 0, web: 1 })).toEqual([
      { platform: "android", devices: 2 },
      { platform: "web", devices: 1 },
    ])
  })
})
