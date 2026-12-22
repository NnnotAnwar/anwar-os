import { describe, expect, it } from "vitest"
import { netKey, splitNets } from "./net"

describe("category nets", () => {
  it("nets a category under its id and keeps uncategorised money in and out apart", () => {
    expect(netKey("food", 500)).toBe("food")
    expect(netKey("food", -500)).toBe("food")
    expect(netKey(null, 500)).not.toBe(netKey(null, -500))
  })

  it("puts each net on the side of its sign", () => {
    const { income, spending, incomeMinor, expenseMinor } = splitNets([
      { id: "salary", amountMinor: 1_000_000 },
      { id: "food", amountMinor: -170_000 },
      { id: "clothes", amountMinor: 30_000 },
      { id: "fun", amountMinor: 0 },
    ])
    expect(income.map((x) => x.id)).toEqual(["salary", "clothes"])
    expect(spending).toEqual([{ id: "food", amountMinor: 170_000 }])
    expect(incomeMinor).toBe(1_030_000)
    expect(expenseMinor).toBe(170_000)
  })
})
