import { describe, expect, it } from "vitest"
import { addMonthsIso, addYearsIso, isIsoDay, isLeapYear, ownerClock } from "./dates"
import {
  addInterval,
  describeSchedule,
  nextAfterDone,
  nextAfterSkip,
  nextYearlyAfter,
  nextYearlyFrom,
  occurrences,
  scheduleColumns,
  scheduleOf,
  type Schedule,
} from "./schedule"

describe("month and year arithmetic", () => {
  it("keeps the day of the month, or the month's last day when it is shorter", () => {
    expect(addMonthsIso("2026-01-15", 1)).toBe("2026-02-15")
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28")
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29")
    expect(addMonthsIso("2026-03-31", 1)).toBe("2026-04-30")
    expect(addMonthsIso("2026-08-31", 6)).toBe("2027-02-28")
    expect(addMonthsIso("2026-12-31", 2)).toBe("2027-02-28")
    expect(addMonthsIso("2026-11-30", 3)).toBe("2027-02-28")
    expect(addMonthsIso("2026-12-15", 1)).toBe("2027-01-15")
    expect(addMonthsIso("2027-01-15", -1)).toBe("2026-12-15")
  })

  it("moves 29 Feb to 28 Feb in a common year and back to the 29th in a leap year", () => {
    expect(addYearsIso("2028-02-29", 1)).toBe("2029-02-28")
    expect(addYearsIso("2028-02-29", 4)).toBe("2032-02-29")
    expect(isLeapYear(2028)).toBe(true)
    expect(isLeapYear(2100)).toBe(false)
    expect(isLeapYear(2000)).toBe(true)
  })

  it("accepts only real days", () => {
    expect(isIsoDay("2028-02-29")).toBe(true)
    expect(isIsoDay("2027-02-29")).toBe(false)
    expect(isIsoDay("2026-04-31")).toBe(false)
    expect(isIsoDay("2026-4-1")).toBe(false)
  })
})

describe("intervals from the last time", () => {
  const every = (n: number, unit: "day" | "week" | "month" | "year"): Schedule => ({ kind: "interval", every: n, unit })

  it("counts from the day it was done, early or late", () => {
    expect(nextAfterDone(every(3, "month"), "2026-12-01", "2026-12-10")).toBe("2027-03-10")
    expect(nextAfterDone(every(3, "month"), "2026-12-01", "2026-11-20")).toBe("2027-02-20")
    expect(nextAfterDone(every(2, "year"), "2026-12-21", "2026-12-21")).toBe("2028-12-21")
    expect(nextAfterDone(every(2, "week"), "2026-12-21", "2026-12-28")).toBe("2027-01-11")
    expect(nextAfterDone(every(10, "day"), "2026-12-21", "2026-12-25")).toBe("2027-01-04")
  })

  it("handles month ends without drifting past them", () => {
    expect(addInterval("2027-01-31", 1, "month")).toBe("2027-02-28")
    expect(addInterval("2028-01-31", 1, "month")).toBe("2028-02-29")
    expect(addInterval("2028-02-29", 1, "year")).toBe("2029-02-28")
    expect(addInterval("2026-10-31", 1, "month")).toBe("2026-11-30")
  })
})

describe("a fixed day each year", () => {
  const tax: Schedule = { kind: "yearly", month: 5, day: 1 }
  const leap: Schedule = { kind: "yearly", month: 2, day: 29 }

  it("finds the first such day after (or from) a date", () => {
    expect(nextYearlyAfter("2026-12-21", 5, 1)).toBe("2027-05-01")
    expect(nextYearlyAfter("2027-05-01", 5, 1)).toBe("2028-05-01")
    expect(nextYearlyFrom("2027-05-01", 5, 1)).toBe("2027-05-01")
    expect(nextYearlyFrom("2027-05-02", 5, 1)).toBe("2028-05-01")
  })

  it("done early or late, the next deadline is next year's", () => {
    // Filed in March for the 1 May deadline: next year's 1 May, not this year's.
    expect(nextAfterDone(tax, "2027-05-01", "2027-03-15")).toBe("2028-05-01")
    expect(nextAfterDone(tax, "2027-05-01", "2027-05-01")).toBe("2028-05-01")
    // Filed late, in June.
    expect(nextAfterDone(tax, "2027-05-01", "2027-06-10")).toBe("2028-05-01")
    // Two years late: the next one after the day it was done.
    expect(nextAfterDone(tax, "2027-05-01", "2029-06-10")).toBe("2030-05-01")
  })

  it("puts 29 Feb on 28 Feb in common years and back on the 29th in leap years", () => {
    expect(nextYearlyFrom("2026-12-21", 2, 29)).toBe("2027-02-28")
    expect(nextAfterDone(leap, "2027-02-28", "2027-02-28")).toBe("2028-02-29")
    expect(nextAfterDone(leap, "2028-02-29", "2028-02-29")).toBe("2029-02-28")
    expect(nextYearlyAfter("2028-02-28", 2, 29)).toBe("2028-02-29")
  })
})

describe("skip this time", () => {
  it("moves one cycle on, as if done on time", () => {
    expect(nextAfterSkip({ kind: "interval", every: 3, unit: "month" }, "2026-12-31", "2026-12-21")).toBe("2027-03-31")
    expect(nextAfterSkip({ kind: "yearly", month: 4, day: 1 }, "2027-04-01", "2027-03-01")).toBe("2028-04-01")
  })

  it("keeps going until the date is after today", () => {
    expect(nextAfterSkip({ kind: "interval", every: 1, unit: "week" }, "2026-11-30", "2026-12-21")).toBe("2026-12-28")
    expect(nextAfterSkip({ kind: "interval", every: 1, unit: "week" }, "2026-11-30", "2026-12-20")).toBe("2026-12-21")
  })

  it("has nothing next for a one-off", () => {
    expect(nextAfterSkip({ kind: "once" }, "2026-12-01", "2026-12-21")).toBeNull()
    expect(nextAfterDone({ kind: "once" }, "2026-12-01", "2026-12-21")).toBeNull()
  })
})

describe("projection and labels", () => {
  it("lists the next occurrences up to a day", () => {
    expect(occurrences({ kind: "interval", every: 4, unit: "month" }, "2027-01-10", "2027-12-31")).toEqual(["2027-01-10", "2027-05-10", "2027-09-10"])
    expect(occurrences({ kind: "once" }, "2027-01-10", "2027-12-31")).toEqual(["2027-01-10"])
  })

  it("describes schedules", () => {
    expect(describeSchedule({ kind: "interval", every: 1, unit: "year" })).toBe("Every year")
    expect(describeSchedule({ kind: "interval", every: 3, unit: "month" })).toBe("Every 3 months")
    expect(describeSchedule({ kind: "yearly", month: 4, day: 1 })).toBe("Every year on 1 Apr")
    expect(describeSchedule({ kind: "once" })).toBe("Once")
  })

  it("round-trips the row's columns", () => {
    const schedules: Schedule[] = [{ kind: "interval", every: 2, unit: "week" }, { kind: "yearly", month: 2, day: 29 }, { kind: "once" }]
    for (const s of schedules) expect(scheduleOf(scheduleColumns(s))).toEqual(s)
  })
})

describe("the owner's day in Europe/Prague", () => {
  const prague = (iso: string) => ownerClock("Europe/Prague", new Date(iso))

  it("turns the day at local midnight, not UTC's", () => {
    expect(prague("2026-12-31T22:59:00Z")).toEqual({ today: "2026-12-31", time: "23:59" })
    expect(prague("2026-12-31T23:00:00Z")).toEqual({ today: "2027-01-01", time: "00:00" })
  })

  it("follows the clock change in spring and autumn (DST)", () => {
    // 29 Mar 2026: 02:00 CET → 03:00 CEST. 10:00 local is 09:00 UTC before, 08:00 UTC after.
    expect(prague("2026-03-28T09:00:00Z")).toEqual({ today: "2026-03-28", time: "10:00" })
    expect(prague("2026-03-29T08:00:00Z")).toEqual({ today: "2026-03-29", time: "10:00" })
    expect(prague("2026-03-28T23:30:00Z")).toEqual({ today: "2026-03-29", time: "00:30" })
    // 25 Oct 2026: 03:00 CEST → 02:00 CET.
    expect(prague("2026-10-25T08:00:00Z")).toEqual({ today: "2026-10-25", time: "09:00" })
    expect(prague("2026-10-25T09:00:00Z")).toEqual({ today: "2026-10-25", time: "10:00" })
    expect(prague("2026-10-24T22:00:00Z")).toEqual({ today: "2026-10-25", time: "00:00" })
  })
})
