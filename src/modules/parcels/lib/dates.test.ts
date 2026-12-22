import { describe, expect, it } from "vitest"
import { createParcelInput, updateParcelInput } from "../schema"
import { isIsoDay } from "./dates"

describe("isIsoDay", () => {
  it("takes real days, leap days included", () => {
    expect(isIsoDay("2026-12-28")).toBe(true)
    expect(isIsoDay("2028-02-29")).toBe(true)
  })

  it("refuses days that don't exist and other shapes", () => {
    expect(isIsoDay("2026-02-31")).toBe(false)
    expect(isIsoDay("2027-02-29")).toBe(false)
    expect(isIsoDay("2026-13-01")).toBe(false)
    expect(isIsoDay("2026-1-1")).toBe(false)
    expect(isIsoDay("28.12.2026")).toBe(false)
  })
})

describe("pickupUntil", () => {
  it("refuses an impossible date with a message instead of failing in the database", () => {
    const created = createParcelInput.safeParse({ number: "Z1234567890", pickupUntil: "2026-02-31" })
    expect(created.success).toBe(false)
    expect(created.error?.issues[0]?.message).toBe("Use a date like 2026-12-28.")
    const updated = updateParcelInput.safeParse({ id: "4f1c7c43-1f0b-4c63-8d3f-6a8a0f1b2c3d", pickupUntil: "2026-04-31" })
    expect(updated.success).toBe(false)
  })

  it("keeps a real date", () => {
    expect(createParcelInput.parse({ number: "Z1234567890", pickupUntil: "2026-12-30" }).pickupUntil).toBe("2026-12-30")
  })
})
