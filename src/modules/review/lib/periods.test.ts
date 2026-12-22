import { describe, expect, it } from "vitest"
import { todayIn } from "@/modules/budget/lib/dates"
import { comparedPeriods, periodLabel } from "./periods"

describe("comparedPeriods", () => {
  it("compares the month so far with the same days of the month before", () => {
    expect(comparedPeriods("2026-12", "2026-12-22")).toEqual({
      period: { from: "2026-12-01", to: "2026-12-22" },
      previousPeriod: { from: "2026-11-01", to: "2026-11-22" },
      sameDays: true,
    })
  })

  it("clamps the day to a shorter month before", () => {
    // 31 → 30
    expect(comparedPeriods("2026-12", "2026-12-31").previousPeriod).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    // March → February, and February in a leap year
    expect(comparedPeriods("2026-03", "2026-03-30").previousPeriod).toEqual({ from: "2026-02-01", to: "2026-02-28" })
    expect(comparedPeriods("2028-03", "2028-03-30").previousPeriod).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    expect(comparedPeriods("2028-03", "2028-03-29").previousPeriod).toEqual({ from: "2028-02-01", to: "2028-02-29" })
    expect(comparedPeriods("2028-03", "2028-03-28").previousPeriod).toEqual({ from: "2028-02-01", to: "2028-02-28" })
  })

  it("keeps the day when the month before is longer", () => {
    expect(comparedPeriods("2026-02", "2026-02-28")).toMatchObject({
      period: { from: "2026-02-01", to: "2026-02-28" },
      previousPeriod: { from: "2026-01-01", to: "2026-01-28" },
    })
  })

  it("crosses the year boundary: January against December", () => {
    expect(comparedPeriods("2027-01", "2027-01-05")).toEqual({
      period: { from: "2027-01-01", to: "2027-01-05" },
      previousPeriod: { from: "2026-12-01", to: "2026-12-05" },
      sameDays: true,
    })
  })

  it("compares the 1st with the 1st", () => {
    expect(comparedPeriods("2026-12", "2026-12-01")).toMatchObject({
      period: { from: "2026-12-01", to: "2026-12-01" },
      previousPeriod: { from: "2026-11-01", to: "2026-11-01" },
    })
  })

  it("compares a month that is over as whole months", () => {
    expect(comparedPeriods("2026-11", "2026-12-22")).toEqual({
      period: { from: "2026-11-01", to: "2026-11-30" },
      previousPeriod: { from: "2026-10-01", to: "2026-10-31" },
      sameDays: false,
    })
    // The report sent on the 1st: last month, whole.
    expect(comparedPeriods("2026-12", "2027-01-01")).toMatchObject({
      period: { from: "2026-12-01", to: "2026-12-31" },
      previousPeriod: { from: "2026-11-01", to: "2026-11-30" },
      sameDays: false,
    })
    expect(comparedPeriods("2026-03", "2026-04-10").previousPeriod).toEqual({ from: "2026-02-01", to: "2026-02-28" })
  })

  it("takes the day in the owner's timezone", () => {
    // 23:30 UTC on 30 November is already 1 December in Prague: day 1 of December.
    const now = new Date("2026-11-30T23:30:00Z")
    expect(comparedPeriods("2026-12", todayIn("Europe/Prague", now)).period).toEqual({ from: "2026-12-01", to: "2026-12-01" })
    // …and still 30 November in New York: November so far, against October 1–30.
    expect(comparedPeriods("2026-11", todayIn("America/New_York", now)).previousPeriod).toEqual({ from: "2026-10-01", to: "2026-10-30" })
  })
})

describe("periodLabel", () => {
  it("names the days while the month runs", () => {
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-22" }, true)).toBe("December 1–22")
    expect(periodLabel({ from: "2026-11-01", to: "2026-11-30" }, true)).toBe("November 1–30")
    expect(periodLabel({ from: "2026-12-01", to: "2026-12-01" }, true)).toBe("December 1")
    expect(periodLabel({ from: "2026-11-01", to: "2026-11-22" }, true, "short")).toBe("Nov 1–22")
  })

  it("names the whole month otherwise", () => {
    expect(periodLabel({ from: "2026-11-01", to: "2026-11-30" }, false)).toBe("November 2026")
    expect(periodLabel({ from: "2026-11-01", to: "2026-11-30" }, false, "short")).toBe("Nov 2026")
  })
})
