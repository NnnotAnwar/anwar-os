import { describe, expect, it } from "vitest"
import { deadlinesFor, lastWorkingDay, mainDeadlineId, suggestedYear } from "./deadlines"

const days = (year: number) => Object.fromEntries(deadlinesFor(year).map((d) => [d.id, d.day]))

describe("tax deadlines", () => {
  it("matches the dates the Finanční správa published for earlier years", () => {
    // Tax year 2025: 16 Feb 2026 (15 Feb was a Sunday), 1 Apr, 4 May (1 May a Friday holiday + weekend), 1 Jul.
    expect(days(2025)).toEqual({ settlement: "2026-02-16", paper: "2026-04-01", electronic: "2026-05-04", advisor: "2026-07-01" })
    // Tax year 2023: 1 Apr 2024 was Easter Monday, so paper moved to 2 Apr; electronic 2 May.
    expect(days(2023)).toMatchObject({ paper: "2024-04-02", electronic: "2024-05-02", advisor: "2024-07-01" })
    // Tax year 2024: 1 Apr 2025, 2 May 2025.
    expect(days(2024)).toMatchObject({ paper: "2025-04-01", electronic: "2025-05-02" })
  })

  it("computes 2026 (filed in 2027): 1 May 2027 is a Saturday and a holiday, so 3 May", () => {
    expect(days(2026)).toEqual({ settlement: "2027-02-15", paper: "2027-04-01", electronic: "2027-05-03", advisor: "2027-07-01" })
    const electronic = deadlinesFor(2026).find((d) => d.id === "electronic")!
    expect(electronic.statutory).toBe("2027-05-01")
    expect(electronic.shiftedBecause).toBe("1 May 2027 is a Saturday and a public holiday (Labour Day)")
    expect(deadlinesFor(2026).find((d) => d.id === "paper")!.shiftedBecause).toBeNull()
  })

  it("never lands on a weekend or holiday, whatever the year", () => {
    for (let year = 2016; year <= 2060; year++) {
      for (const d of deadlinesFor(year)) {
        expect(lastWorkingDay(d.day)).toBe(d.day)
        expect(d.day >= d.statutory).toBe(true)
      }
      // 1 May is always a holiday: the electronic deadline is never 1 May.
      expect(days(year).electronic).not.toBe(`${year + 1}-05-01`)
    }
  })

  it("moves over Easter and a weekend together", () => {
    // 2029: Easter Monday is 2 Apr; 1 Apr is a Sunday → Monday is a holiday too → Tue 3 Apr.
    expect(lastWorkingDay("2029-04-01")).toBe("2029-04-03")
  })

  it("picks the deadline that counts and the year being prepared", () => {
    expect(mainDeadlineId("employer", "file")).toBe("settlement")
    expect(mainDeadlineId("advisor", "settlement")).toBe("advisor")
    expect(mainDeadlineId("undecided", "settlement")).toBe("settlement")
    expect(mainDeadlineId("undecided", "incomplete")).toBe("electronic")
    expect(suggestedYear("2026-12-22")).toBe(2026)
    expect(suggestedYear("2027-03-10")).toBe(2026)
    expect(suggestedYear("2027-07-01")).toBe(2027)
  })
})
