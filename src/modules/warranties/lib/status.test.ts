import { describe, expect, it } from "vitest"
import { endsOnFor, monthsLabel, periodLabel } from "./period"
import { imageMime, purchaseName } from "./receipt"
import { byEnd, leftWords, warrantyStatus } from "./status"

const today = "2026-12-22"

describe("warranty status", () => {
  it("is under warranty with time left in words", () => {
    expect(warrantyStatus({ endsOn: "2028-12-22", latestOutcome: null }, today)).toEqual({
      tone: "active",
      daysLeft: 731,
      active: true,
      label: "Under warranty",
      detail: "Until 22 Dec 2028 · 2 years left",
    })
  })

  it("is ending soon within 30 days, and on the last day", () => {
    expect(warrantyStatus({ endsOn: "2027-01-21", latestOutcome: null }, today)).toMatchObject({ tone: "ending", label: "Ends in 30 days", active: true })
    expect(warrantyStatus({ endsOn: "2027-01-22", latestOutcome: null }, today).tone).toBe("active")
    expect(warrantyStatus({ endsOn: "2026-12-23", latestOutcome: null }, today).label).toBe("Ends tomorrow")
    expect(warrantyStatus({ endsOn: today, latestOutcome: null }, today)).toMatchObject({ tone: "ending", label: "Ends today" })
  })

  it("is expired the day after the last covered day", () => {
    expect(warrantyStatus({ endsOn: "2026-12-21", latestOutcome: null }, today)).toMatchObject({ tone: "expired", active: false, detail: "Expired 21 Dec 2026" })
  })

  it("is claimed while a claim is open (still active) or after a replacement or refund (not)", () => {
    expect(warrantyStatus({ endsOn: "2027-01-01", latestOutcome: "open" }, today)).toMatchObject({ tone: "claimed", active: true, label: "Claim open" })
    expect(warrantyStatus({ endsOn: "2026-01-01", latestOutcome: "open" }, today)).toMatchObject({ tone: "claimed", active: true })
    expect(warrantyStatus({ endsOn: "2028-01-01", latestOutcome: "refunded" }, today)).toMatchObject({ tone: "claimed", active: false, label: "Refunded" })
    expect(warrantyStatus({ endsOn: "2028-01-01", latestOutcome: "replaced" }, today).active).toBe(false)
  })

  it("keeps running after a repair or a rejected claim", () => {
    expect(warrantyStatus({ endsOn: "2028-01-01", latestOutcome: "repaired" }, today).tone).toBe("active")
    expect(warrantyStatus({ endsOn: "2027-01-01", latestOutcome: "rejected" }, today).tone).toBe("ending")
  })

  it("says what's left roughly", () => {
    expect(leftWords(1)).toBe("1 day")
    expect(leftWords(44)).toBe("44 days")
    expect(leftWords(60)).toBe("2 months")
    expect(leftWords(400)).toBe("13 months")
    expect(leftWords(800)).toBe("2 years 2 months")
  })

  it("sorts by the end date, then the name", () => {
    const list = [
      { endsOn: "2027-02-01", name: "B" },
      { endsOn: "2027-01-01", name: "Z" },
      { endsOn: "2027-02-01", name: "A" },
    ]
    expect(list.sort(byEnd).map((i) => i.name)).toEqual(["Z", "A", "B"])
  })
})

describe("warranty period", () => {
  it("adds calendar months, clamping to the month's end", () => {
    expect(endsOnFor("2026-12-22", 24)).toBe("2028-12-22")
    expect(endsOnFor("2026-08-31", 6)).toBe("2027-02-28")
    expect(endsOnFor("2027-08-31", 6)).toBe("2028-02-29")
  })

  it("labels lengths in years when whole", () => {
    expect(monthsLabel(12)).toBe("1 year")
    expect(monthsLabel(24)).toBe("2 years")
    expect(monthsLabel(18)).toBe("18 months")
    expect(monthsLabel(1)).toBe("1 month")
    expect(periodLabel(null)).toBe("Custom end date")
  })
})

describe("from a receipt", () => {
  it("names the purchase from what was bought, the note or the shop", () => {
    expect(purchaseName("vacuum cleaner", "Alza", "Alza")).toBe("Vacuum cleaner")
    expect(purchaseName(null, "Dyson V12 · 12.00 EUR", null)).toBe("Dyson V12")
    expect(purchaseName("  ", "", "Datart")).toBe("Datart")
    expect(purchaseName(null, null, null)).toBe("Purchase")
    expect(purchaseName("x".repeat(200), null, null)).toHaveLength(120)
  })

  it("knows a photo's type from its first bytes", () => {
    expect(imageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe("image/jpeg")
    expect(imageMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("image/png")
    expect(imageMime(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp")
    expect(imageMime(new TextEncoder().encode("GIF89a"))).toBe("image/gif")
    expect(imageMime(new TextEncoder().encode("%PDF-1.7"))).toBeNull()
    expect(imageMime(new Uint8Array([]))).toBeNull()
  })
})
