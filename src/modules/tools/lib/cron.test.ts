import { CronExpressionParser } from "cron-parser"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { analyzeCron, formatRelative, formatRun, nextRuns, type CronAnalysis } from "./cron"

function schedule(text: string) {
  const result = analyzeCron(text)
  if (!result.ok || result.kind !== "schedule") throw new Error(`expected a schedule for ${text}: ${JSON.stringify(result)}`)
  return result
}

function error(text: string): Extract<CronAnalysis, { ok: false }> {
  const result = analyzeCron(text)
  if (result.ok) throw new Error(`expected an error for ${text}`)
  return result
}

const field = (text: string, key: string) => schedule(text).fields.find((f) => f.key === key)!

describe("analyzeCron", () => {
  it("describes five-field expressions in 24-hour time", () => {
    const r = schedule("0 9 * * 1-5")
    expect(r.description).toBe("At 09:00, Monday through Friday")
    expect(r.hasSeconds).toBe(false)
    expect(r.fields.map((f) => f.key)).toEqual(["minute", "hour", "dayOfMonth", "month", "dayOfWeek"])
    expect(schedule("*/5 * * * *").description).toBe("Every 5 minutes")
  })

  it("normalises spacing", () => {
    expect(schedule("  0   9 * *\t1 ").expression).toBe("0 9 * * 1")
  })

  it("reads six fields as seconds first", () => {
    const r = schedule("30 * * * * *")
    expect(r.hasSeconds).toBe(true)
    expect(r.fields[0]).toMatchObject({ key: "second", raw: "30", meaning: "Second 30" })
  })

  it("expands macros", () => {
    const r = schedule("@daily")
    expect(r.macro).toBe("@daily")
    expect(r.expression).toBe("0 0 * * *")
    expect(r.description).toBe("At 00:00")
    expect(schedule("@WEEKLY").expression).toBe("0 0 * * 0")
    expect(schedule("@annually").expression).toBe("0 0 1 1 *")
  })

  it("treats @reboot as a one-off with no schedule", () => {
    expect(analyzeCron("@reboot")).toMatchObject({ ok: true, kind: "reboot" })
  })

  it("flags an empty input without calling it an error", () => {
    expect(analyzeCron("   ")).toMatchObject({ ok: false, empty: true })
  })

  it("rejects the wrong number of fields", () => {
    expect(error("0 0 * *").error).toMatch(/needs 5 fields.*has 4/)
    expect(error("0 0 0 * * * 2027").error).toMatch(/7 fields/)
  })

  it("points at the field that's wrong", () => {
    expect(error("61 * * * *")).toMatchObject({ field: "minute", error: expect.stringMatching(/Minute: 61 is out of range.*0 to 59/) })
    expect(error("0 24 * * *").field).toBe("hour")
    expect(error("0 0 0 * *").field).toBe("dayOfMonth")
    expect(error("0 0 * 13 *").field).toBe("month")
    expect(error("0 0 * * 8").field).toBe("dayOfWeek")
    expect(error("*/0 * * * *").error).toMatch(/step of 0/)
    expect(error("5-1 * * * *").error).toMatch(/runs backwards/)
    expect(error("0 0 * FOO *").error).toMatch(/JAN–DEC/)
    expect(error("a b c d e").field).toBe("minute")
    expect(error("1,,2 * * * *").error).toMatch(/empty item/)
    expect(error("0 ? * * *").error).toMatch(/\? only works/)
    expect(error("0 0 5L * *").error).toMatch(/isn’t valid here/)
    expect(error("0 0 * * 15W").error).toMatch(/W belongs in day of month/)
    expect(error("L * * * *").error).toMatch(/only work in the day fields/)
    expect(error("0 0 * * 5#6").error).toMatch(/1–5/)
    expect(error("0 0 * * 1#1,5#3").error).toMatch(/# can’t be combined/)
    expect(error("@sometimes").error).toMatch(/Unknown shorthand/)
  })

  it("explains each field", () => {
    expect(field("*/15 * * * *", "minute")).toMatchObject({
      meaning: "Every 15 minutes, starting at minute 0",
      values: [0, 15, 30, 45],
      any: false,
    })
    expect(field("0 9-17/2 * * *", "hour")).toMatchObject({
      meaning: "Every 2 hours within hours 9 through 17",
      values: [9, 11, 13, 15, 17],
    })
    expect(field("5/20 * * * *", "minute").values).toEqual([5, 25, 45])
    expect(field("0,30 * * * *", "minute").meaning).toBe("Minutes 0 and 30")
    expect(field("0 0 1,15 * *", "dayOfMonth").meaning).toBe("Days 1 and 15")
    expect(field("0 0 * JAN-MAR *", "month")).toMatchObject({ meaning: "January through March", values: [1, 2, 3] })
    expect(field("0 0 * * MON-FRI", "dayOfWeek")).toMatchObject({ meaning: "Monday through Friday", values: [1, 2, 3, 4, 5] })
    expect(field("0 0 * * 6,0", "dayOfWeek").meaning).toBe("Saturday and Sunday")
    expect(field("0 0 * * *", "dayOfWeek")).toMatchObject({ meaning: "Every day", any: true })
    expect(field("0 0 ? * 1", "dayOfMonth")).toMatchObject({ meaning: "Any day (no specific value)", any: true })
  })

  it("folds weekday 7 into Sunday", () => {
    expect(field("0 0 * * 7", "dayOfWeek")).toMatchObject({ meaning: "Sunday", values: [0] })
    expect(field("0 0 * * 5-7", "dayOfWeek").values).toEqual([0, 5, 6])
  })

  it("understands L, W and #", () => {
    expect(field("0 0 L * *", "dayOfMonth")).toMatchObject({ meaning: "The last day of the month", values: null })
    expect(field("0 0 LW * *", "dayOfMonth").meaning).toBe("The last weekday (Mon–Fri) of the month")
    expect(field("0 0 L-3 * *", "dayOfMonth").meaning).toBe("3 days before the last day of the month")
    expect(field("0 0 15W * *", "dayOfMonth").meaning).toBe("The weekday (Mon–Fri) nearest day 15")
    expect(field("0 0 * * 5L", "dayOfWeek").meaning).toBe("The last Friday of the month")
    expect(field("0 0 * * FRI#3", "dayOfWeek").meaning).toBe("The third Friday of the month")
    expect(schedule("0 12 * * 5#3").description).toBe("At 12:00, on the third Friday of the month")
  })

  it("notes the day-of-month / day-of-week OR rule", () => {
    expect(schedule("0 0 1 * 1")).toMatchObject({ dayOrRule: true, starQuirk: false })
    expect(schedule("0 0 */2 * 1")).toMatchObject({ dayOrRule: true, starQuirk: true })
    expect(schedule("0 0 1 * *").dayOrRule).toBe(false)
    expect(schedule("0 0 * * 1").dayOrRule).toBe(false)
    expect(schedule("0 0 ? * 1").dayOrRule).toBe(false)
  })
})

describe("nextRuns", () => {
  // A Monday morning in Prague (UTC+1 in winter).
  const NOW = new Date("2026-12-14T10:00:00Z")

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const iso = (result: ReturnType<typeof nextRuns>) => {
    if (!result.ok) throw new Error(result.error)
    return result.runs.map((d) => d.toISOString())
  }

  it("lists the next ten runs after now", () => {
    const runs = iso(nextRuns(CronExpressionParser, "*/5 * * * *", { now: new Date(), timeZone: "UTC" }))
    expect(runs).toHaveLength(10)
    expect(runs[0]).toBe("2026-12-14T10:05:00.000Z")
    expect(runs[9]).toBe("2026-12-14T10:50:00.000Z")
  })

  it("respects the time zone", () => {
    const prague = iso(nextRuns(CronExpressionParser, "0 9 * * 1-5", { now: NOW, timeZone: "Europe/Prague", count: 3 }))
    expect(prague).toEqual(["2026-12-15T08:00:00.000Z", "2026-12-16T08:00:00.000Z", "2026-12-17T08:00:00.000Z"])
    const utc = iso(nextRuns(CronExpressionParser, "0 9 * * 1-5", { now: NOW, timeZone: "UTC", count: 1 }))
    expect(utc).toEqual(["2026-12-15T09:00:00.000Z"])
  })

  it("follows daylight saving time", () => {
    const runs = iso(
      nextRuns(CronExpressionParser, "0 12 * * *", { now: new Date("2027-03-27T00:00:00Z"), timeZone: "Europe/Prague", count: 2 }),
    )
    // 12:00 CET, then 12:00 CEST the day the clocks go forward.
    expect(runs).toEqual(["2027-03-27T11:00:00.000Z", "2027-03-28T10:00:00.000Z"])
  })

  it("runs when either day field matches", () => {
    const runs = iso(nextRuns(CronExpressionParser, "0 0 1 * 1", { now: NOW, timeZone: "UTC", count: 3 }))
    // Mondays 21 and 28 Dec, then Friday 1 Jan.
    expect(runs).toEqual(["2026-12-21T00:00:00.000Z", "2026-12-28T00:00:00.000Z", "2027-01-01T00:00:00.000Z"])
  })

  it("handles seconds, L and #", () => {
    expect(iso(nextRuns(CronExpressionParser, "30 * * * * *", { now: NOW, timeZone: "UTC", count: 1 }))).toEqual([
      "2026-12-14T10:00:30.000Z",
    ])
    expect(iso(nextRuns(CronExpressionParser, "0 0 L * *", { now: NOW, timeZone: "UTC", count: 2 }))).toEqual([
      "2026-12-31T00:00:00.000Z",
      "2027-01-31T00:00:00.000Z",
    ])
    expect(iso(nextRuns(CronExpressionParser, "0 12 * * 5#3", { now: NOW, timeZone: "UTC", count: 1 }))).toEqual([
      "2026-12-18T12:00:00.000Z",
    ])
  })

  it("returns errors instead of throwing", () => {
    expect(nextRuns(CronExpressionParser, "0 0 15W * *", { now: NOW, timeZone: "UTC" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/W or L-n/),
    })
    expect(nextRuns(CronExpressionParser, "0 0 30 2 *", { now: NOW, timeZone: "UTC" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/never runs/),
    })
    expect(nextRuns(CronExpressionParser, "0 0 * * *", { now: NOW, timeZone: "Mars/Olympus" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Unknown time zone/),
    })
  })
})

describe("formatRelative", () => {
  const now = new Date("2026-12-14T10:00:00Z")
  const later = (ms: number) => new Date(now.getTime() + ms)

  it("counts seconds, minutes, hours and days", () => {
    expect(formatRelative(now, now)).toBe("now")
    expect(formatRelative(now, later(45_000))).toBe("in 45 s")
    expect(formatRelative(now, later(4 * 60_000 + 59_000))).toBe("in 5 min")
    expect(formatRelative(now, later((3 * 60 + 12) * 60_000))).toBe("in 3 h 12 min")
    expect(formatRelative(now, later(2 * 3_600_000))).toBe("in 2 h")
    expect(formatRelative(now, later((52 * 60 + 5) * 60_000))).toBe("in 2 d 4 h")
    expect(formatRelative(now, later(48 * 3_600_000))).toBe("in 2 d")
  })
})

describe("formatRun", () => {
  it("shows weekday, date, 24-hour time and offset in the zone", () => {
    const moment = new Date("2026-12-15T08:00:00Z")
    expect(formatRun(moment, "Europe/Prague")).toEqual({ weekday: "Tue", date: "15 Dec 2026", time: "09:00", offset: "UTC+1" })
    expect(formatRun(moment, "UTC")).toMatchObject({ time: "08:00", offset: "UTC" })
    expect(formatRun(new Date("2026-12-15T08:00:30Z"), "UTC", true).time).toBe("08:00:30")
    expect(formatRun(new Date("2026-12-14T23:30:00Z"), "America/New_York")).toMatchObject({ weekday: "Mon", time: "18:30", offset: "UTC-5" })
  })
})
