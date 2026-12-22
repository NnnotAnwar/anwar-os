import { describe, expect, it } from "vitest"
import { netByGroup, netKey, splitNets } from "./net"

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

  it("nets each category within its group (a currency), never across groups", () => {
    const totals = netByGroup([
      { group: "EUR", categoryId: "clothes", amountMinor: -10_000 },
      { group: "EUR", categoryId: "clothes", amountMinor: 4_000 }, // a refund
      { group: "EUR", categoryId: "fun", amountMinor: 2_000 }, // back for last month: money in
      { group: "EUR", categoryId: null, amountMinor: -500 },
      { group: "EUR", categoryId: null, amountMinor: 700 }, // uncategorised: doesn't net
      { group: "XTS", categoryId: "clothes", amountMinor: 300 },
      { group: "XTS", categoryId: "food", amountMinor: -300 },
      { group: "PLN", categoryId: "food", amountMinor: -100 },
      { group: "PLN", categoryId: "food", amountMinor: 100 }, // nets to nothing: no entry
    ])
    expect(Object.fromEntries(totals)).toEqual({
      EUR: { incomeMinor: 2_700, expenseMinor: 6_500 },
      XTS: { incomeMinor: 300, expenseMinor: 300 },
    })
  })
})
