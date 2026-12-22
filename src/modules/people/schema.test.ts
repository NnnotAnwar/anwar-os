import { describe, expect, it } from "vitest"
import { birthdaysInput } from "./schema"

describe("birthdaysInput", () => {
  it("takes a range of up to a year (a leap year included)", () => {
    expect(birthdaysInput.safeParse({ from: "2028-01-01", to: "2028-12-31" }).success).toBe(true)
    expect(birthdaysInput.safeParse({ from: "2026-12-22", to: "2027-12-22" }).success).toBe(true)
    expect(birthdaysInput.safeParse({ from: "2026-12-22", to: "2026-12-22" }).success).toBe(true)
  })

  it("refuses a backwards range and one longer than a year", () => {
    expect(birthdaysInput.safeParse({ from: "2026-12-22", to: "2026-12-21" }).success).toBe(false)
    expect(birthdaysInput.safeParse({ from: "2026-01-01", to: "2027-01-03" }).success).toBe(false)
    expect(birthdaysInput.safeParse({ from: "0001-01-01", to: "9999-12-31" }).success).toBe(false)
  })
})
