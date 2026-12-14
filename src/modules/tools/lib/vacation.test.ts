import { describe, expect, it } from "vitest"
import { bridgeCandidates, defaultPlannerYear, findBridges, formatDay, formatRange, planYear, type Bridge } from "./vacation"

const find = (list: Bridge[], from: string, to = from) => list.find((b) => b.from === from && b.to === to)

describe("defaultPlannerYear", () => {
  it("switches to next year from October", () => {
    expect(defaultPlannerYear("2026-09-30")).toBe(2026)
    expect(defaultPlannerYear("2026-10-01")).toBe(2027)
    expect(defaultPlannerYear("2026-12-14")).toBe(2027)
    expect(defaultPlannerYear("2027-01-01")).toBe(2027)
  })
})

describe("findBridges", () => {
  const y2026 = findBridges(2026, { maxLeave: 5 })

  it("puts the Thursday before Easter 2026 at the top: 1 day → 5 off", () => {
    expect(y2026[0]).toMatchObject({
      from: "2026-04-02",
      to: "2026-04-02",
      start: "2026-04-02",
      end: "2026-04-06",
      leaveDays: 1,
      daysOff: 5,
      efficiency: 5,
    })
    expect(y2026[0]!.holidays.map((h) => h.key)).toEqual(["good-friday", "easter-monday"])
  })

  it("bridges Christmas to New Year 2027: 4 days → 11 off", () => {
    const christmas = find(y2026, "2026-12-28", "2026-12-31")
    expect(christmas).toMatchObject({ start: "2026-12-24", end: "2027-01-03", leaveDays: 4, daysOff: 11 })
    expect(christmas!.leave).toEqual(["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"])
    expect(christmas!.holidays.map((h) => h.key)).toEqual(["christmas-eve", "christmas-day", "new-year"])
  })

  it("joins 1 May and 8 May 2026 (both Fridays): 4 days → 10 off", () => {
    expect(find(y2026, "2026-05-04", "2026-05-07")).toMatchObject({ start: "2026-05-01", end: "2026-05-10", daysOff: 10 })
  })

  it("skips holidays inside a block when counting leave", () => {
    const may = find(findBridges(2026, { maxLeave: 9 }), "2026-05-04", "2026-05-15")
    expect(may).toMatchObject({ leaveDays: 9, daysOff: 17, start: "2026-05-01", end: "2026-05-17" })
    expect(may!.leave).not.toContain("2026-05-08")
  })

  it("uses the Monday–Tuesday holidays of July 2027", () => {
    const y2027 = findBridges(2027, { maxLeave: 5 })
    expect(find(y2027, "2027-07-02")).toMatchObject({ start: "2027-07-02", end: "2027-07-06", daysOff: 5 })
    expect(find(y2027, "2027-07-07", "2027-07-09")).toMatchObject({ start: "2027-07-03", end: "2027-07-11", daysOff: 9 })
  })

  it("never suggests an ordinary week, a lone day next to a midweek holiday, or more leave than allowed", () => {
    for (const b of y2026) {
      expect(b.holidays.length).toBeGreaterThan(0)
      expect(b.leaveDays).toBeLessThanOrEqual(5)
      expect(b.daysOff).toBeGreaterThanOrEqual(4)
    }
    // Wed 28 Oct 2026: Tue 27 alone would be two days off.
    expect(find(y2026, "2026-10-27")).toBeUndefined()
  })

  it("drops options beaten by an overlapping one, and ranks by days off per leave day", () => {
    // Mon 4 – Mon 11 May 2026 (5 days → 11 off) is no bridge: Tue 12 is a working day.
    expect(find(findBridges(2026, { maxLeave: 5 }), "2026-05-04", "2026-05-11")).toBeUndefined()
    for (let i = 1; i < y2026.length; i++) {
      expect(y2026[i - 1]!.efficiency).toBeGreaterThanOrEqual(y2026[i]!.efficiency - 1e-9)
    }
  })

  it("keeps only breaks that start after a given day", () => {
    const later = findBridges(2026, { maxLeave: 5, after: "2026-12-14" })
    expect(later.length).toBeGreaterThan(0)
    expect(later.every((b) => b.start > "2026-12-14")).toBe(true)
    expect(find(later, "2026-12-23")).toMatchObject({ start: "2026-12-23", end: "2026-12-27", daysOff: 5 })
    expect(findBridges(2026, { maxLeave: 5, after: "2026-12-31" })).toEqual([])
  })

  it("returns nothing without leave", () => {
    expect(findBridges(2026, { maxLeave: 0 })).toEqual([])
  })
})

describe("planYear", () => {
  it("spends 5 days in 2026 on five 1-day bridges → 22 days off", () => {
    const plan = planYear(2026, 5)
    expect(plan).toMatchObject({ leaveUsed: 5, daysOff: 22, leftover: 0 })
    expect(plan.bridges.map((b) => b.from)).toEqual(["2026-01-02", "2026-04-02", "2026-04-30", "2026-05-07", "2026-12-23"])
  })

  it("spends 20 days in 2026 → 58 days off, breaks apart and in date order", () => {
    const plan = planYear(2026, 20)
    expect(plan).toMatchObject({ leaveUsed: 20, daysOff: 58, leftover: 0 })
    for (let i = 1; i < plan.bridges.length; i++) expect(plan.bridges[i - 1]!.end < plan.bridges[i]!.start).toBe(true)
    expect(plan.bridges.reduce((s, b) => s + b.daysOff, 0)).toBe(58)
  })

  it("finds the best combination (checked by brute force for 3 days in 2027)", () => {
    const budget = 3
    const all = bridgeCandidates(2027, { maxLeave: budget })
    let best = 0
    const search = (from: number, left: number, total: number, picked: Bridge[]) => {
      best = Math.max(best, total)
      for (let i = from; i < all.length; i++) {
        const b = all[i]!
        if (b.leaveDays > left) continue
        if (picked.some((p) => p.start <= b.end && b.start <= p.end)) continue
        search(i + 1, left - b.leaveDays, total + b.daysOff, [...picked, b])
      }
    }
    search(0, budget, 0, [])
    expect(planYear(2027, budget).daysOff).toBe(best)
  })

  it("reports leave it can't place", () => {
    expect(planYear(2026, 0)).toEqual({ bridges: [], leaveUsed: 0, daysOff: 0, leftover: 0 })
    const late = planYear(2026, 10, { after: "2026-12-20" })
    expect(late.leftover).toBeGreaterThan(0)
    expect(late.leaveUsed + late.leftover).toBe(10)
  })
})

describe("formatting", () => {
  it("writes short English dates, with the year only when it differs", () => {
    expect(formatDay("2026-12-28", { year: 2026 })).toBe("Mon 28 Dec")
    expect(formatDay("2027-01-03", { year: 2026 })).toBe("Sun 3 Jan 2027")
    expect(formatDay("2026-04-05", { weekday: false })).toBe("5 Apr")
    expect(formatRange("2026-12-24", "2027-01-03", { year: 2026 })).toBe("Thu 24 Dec – Sun 3 Jan 2027")
    expect(formatRange("2026-04-02", "2026-04-02")).toBe("Thu 2 Apr")
  })
})
