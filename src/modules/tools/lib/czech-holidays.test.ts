import { describe, expect, it } from "vitest"
import {
  addDays,
  easterSunday,
  holidayOn,
  holidaysIn,
  isHoliday,
  isWeekend,
  isWorkingDay,
  toDayNumber,
  weekday,
  workingDaysBetween,
  workingDaysByMonth,
  workingDaysInMonth,
  workingDaysInYear,
} from "./czech-holidays"

describe("easterSunday", () => {
  it.each([
    [2008, "2008-03-23"],
    [2019, "2019-04-21"],
    [2024, "2024-03-31"],
    [2025, "2025-04-20"],
    [2026, "2026-04-05"],
    [2027, "2027-03-28"],
    [2038, "2038-04-25"], // the latest possible date
    [2285, "2285-03-22"], // the earliest possible date
  ])("%i → %s", (year, date) => {
    expect(easterSunday(year)).toBe(date)
  })
})

describe("holidaysIn", () => {
  it("lists the 13 holidays of 2026 in date order", () => {
    const list = holidaysIn(2026)
    expect(list.map((h) => h.date)).toEqual([
      "2026-01-01",
      "2026-04-03",
      "2026-04-06",
      "2026-05-01",
      "2026-05-08",
      "2026-07-05",
      "2026-07-06",
      "2026-09-28",
      "2026-10-28",
      "2026-11-17",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
    ])
    expect(list.every((h) => h.name && h.short && h.nameCs)).toBe(true)
  })

  it("has no Good Friday before 2016", () => {
    expect(holidaysIn(2015)).toHaveLength(12)
    expect(holidaysIn(2015).some((h) => h.key === "good-friday")).toBe(false)
    expect(holidayOn("2016-03-25")?.key).toBe("good-friday")
  })

  it("returns a copy", () => {
    holidaysIn(2026).pop()
    expect(holidaysIn(2026)).toHaveLength(13)
  })
})

describe("day checks", () => {
  it("knows weekdays without time-zone drift", () => {
    expect(weekday("2026-01-01")).toBe(4) // Thursday
    expect(weekday("2027-03-28")).toBe(0) // Sunday
    expect(weekday("1969-12-31")).toBe(3) // Wednesday, before the epoch
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29")
  })

  it("tells holidays, weekends and working days apart", () => {
    expect(isHoliday("2026-07-05")).toBe(true)
    expect(isWeekend("2026-07-05")).toBe(true) // Sunday: lost, no substitute day
    expect(isWorkingDay("2026-07-06")).toBe(false) // Monday holiday
    expect(isWorkingDay("2026-07-07")).toBe(true)
    expect(isWorkingDay("2026-07-11")).toBe(false) // Saturday
    expect(holidayOn("2026-07-07")).toBeUndefined()
  })

  it("rejects malformed and impossible dates", () => {
    expect(() => toDayNumber("2026-2-3")).toThrow()
    expect(() => toDayNumber("2026-02-30")).toThrow()
  })
})

describe("working days", () => {
  // 2026: 261 weekdays, 11 holidays on a weekday (5 Jul and 26 Dec are weekends).
  // kurzy.cz/mzdy/fond-pracovni-doby and rulecalc.com both give 250.
  it("counts 250 in 2026", () => {
    expect(workingDaysInYear(2026)).toBe(250)
  })

  // 2027: 261 weekdays, only 9 holidays on a weekday.
  it("counts 252 in 2027", () => {
    expect(workingDaysInYear(2027)).toBe(252)
  })

  it("counts 251 in 2025", () => {
    expect(workingDaysInYear(2025)).toBe(251)
  })

  it("counts per month, adding up to the year", () => {
    expect(workingDaysInMonth(2026, 4)).toBe(20) // 22 weekdays − Good Friday − Easter Monday
    expect(workingDaysInMonth(2026, 12)).toBe(21) // 23 weekdays − 24 and 25 Dec
    expect(workingDaysInMonth(2024, 2)).toBe(21) // leap February
    const months = workingDaysByMonth(2026)
    expect(months).toHaveLength(12)
    expect(months.reduce((a, b) => a + b, 0)).toBe(250)
  })

  it("counts a range across the new year, both ends included", () => {
    expect(workingDaysBetween("2026-12-21", "2027-01-03")).toBe(7)
    expect(workingDaysBetween("2026-12-28", "2026-12-28")).toBe(1)
    expect(workingDaysBetween("2026-12-28", "2026-12-27")).toBe(0)
  })
})
