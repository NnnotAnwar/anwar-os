import { describe, expect, it } from "vitest"
import { attachedToSummary } from "./attached-to"

describe("attachedToSummary", () => {
  it("is null when nothing uses the files", () => {
    expect(attachedToSummary([])).toBeNull()
  })

  it("names each place once, in order", () => {
    expect(attachedToSummary(["Tax 2025 · Payslips", "Warranty · Dishwasher", "Tax 2025 · Payslips"])).toBe(
      "Tax 2025 · Payslips, Warranty · Dishwasher",
    )
  })

  it("counts the rest past the limit", () => {
    expect(attachedToSummary(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more")
    expect(attachedToSummary(["A", "B", "C"])).toBe("A, B, C")
    expect(attachedToSummary(["A", "B"], 1)).toBe("A and 1 more")
  })
})
