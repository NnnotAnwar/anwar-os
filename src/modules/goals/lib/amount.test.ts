import { describe, expect, it } from "vitest"
import { parseGoalNumber } from "./amount"

describe("parseGoalNumber", () => {
  it("reads numbers the way Budget reads amounts", () => {
    expect(parseGoalNumber("20")).toBe(20)
    expect(parseGoalNumber("12,5")).toBe(12.5)
    expect(parseGoalNumber("12.5")).toBe(12.5)
    expect(parseGoalNumber("1 000")).toBe(1000)
    expect(parseGoalNumber("1 000,50")).toBe(1000.5)
    expect(parseGoalNumber("1,000.50")).toBe(1000.5)
    expect(parseGoalNumber(" 0 ")).toBe(0)
  })

  it("reads back what the editor writes", () => {
    for (const n of [1, 0.5, 12.35, 1000.5, 250000]) expect(parseGoalNumber(String(n))).toBe(n)
  })

  it("refuses text, negatives and empty input", () => {
    expect(parseGoalNumber("")).toBeNull()
    expect(parseGoalNumber("   ")).toBeNull()
    expect(parseGoalNumber("twenty")).toBeNull()
    expect(parseGoalNumber("-5")).toBeNull()
    expect(parseGoalNumber("1,2,3")).toBeNull()
  })
})
