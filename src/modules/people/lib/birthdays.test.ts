import { describe, expect, it } from "vitest"
import { ageOn, birthdayIn, birthdaysBetween, daysInMonth, formatBirthday, isValidBirthday, nextBirthday, upcomingBirthday } from "./birthdays"

describe("birthdays", () => {
  it("checks the day against the month and, when given, the year", () => {
    expect(isValidBirthday({ month: 2, day: 29, year: null })).toBe(true)
    expect(isValidBirthday({ month: 2, day: 29, year: 2000 })).toBe(true)
    expect(isValidBirthday({ month: 2, day: 29, year: 1900 })).toBe(false)
    expect(isValidBirthday({ month: 2, day: 29, year: 2023 })).toBe(false)
    expect(isValidBirthday({ month: 4, day: 31, year: null })).toBe(false)
    expect(isValidBirthday({ month: 13, day: 1, year: null })).toBe(false)
    expect(isValidBirthday({ month: 1, day: 0, year: null })).toBe(false)
    expect(isValidBirthday({ month: 1, day: 1, year: 1899 })).toBe(false)
    expect(daysInMonth(2)).toBe(29)
    expect(daysInMonth(2, 2026)).toBe(28)
  })

  it("puts 29 February on the 28th in common years", () => {
    expect(birthdayIn(2027, { month: 2, day: 29 })).toBe("2027-02-28")
    expect(birthdayIn(2028, { month: 2, day: 29 })).toBe("2028-02-29")
  })

  it("finds the next birthday from today, today included", () => {
    expect(nextBirthday({ month: 12, day: 24 }, "2026-12-21")).toBe("2026-12-24")
    expect(nextBirthday({ month: 12, day: 21 }, "2026-12-21")).toBe("2026-12-21")
    expect(nextBirthday({ month: 1, day: 5 }, "2026-12-21")).toBe("2027-01-05")
    expect(nextBirthday({ month: 12, day: 20 }, "2026-12-21")).toBe("2027-12-20")
  })

  it("says the age they turn when the year is known", () => {
    expect(ageOn({ year: 1990 }, "2026-12-24")).toBe(36)
    expect(ageOn({ year: null }, "2026-12-24")).toBeNull()
    expect(upcomingBirthday({ month: 1, day: 5, year: 2000 }, "2026-12-21")).toEqual({ date: "2027-01-05", daysLeft: 15, age: 27 })
  })

  it("lists every birthday in a range, across the new year, never before birth", () => {
    expect(birthdaysBetween({ month: 1, day: 2, year: null }, "2026-12-01", "2027-01-31")).toEqual(["2027-01-02"])
    expect(birthdaysBetween({ month: 12, day: 30, year: null }, "2025-12-01", "2027-01-31")).toEqual(["2025-12-30", "2026-12-30"])
    expect(birthdaysBetween({ month: 3, day: 1, year: 2027 }, "2026-01-01", "2027-12-31")).toEqual(["2027-03-01"])
    expect(birthdaysBetween({ month: 3, day: 1, year: null }, "2026-03-02", "2026-04-01")).toEqual([])
  })

  it("formats with and without the year", () => {
    expect(formatBirthday({ month: 12, day: 24, year: null })).toBe("24 Dec")
    expect(formatBirthday({ month: 3, day: 1, year: 1990 })).toBe("1 Mar 1990")
  })
})
