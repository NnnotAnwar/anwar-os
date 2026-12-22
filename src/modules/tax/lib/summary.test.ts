import { describe, expect, it } from "vitest"
import { summarize, totalsByRule, type MoneyTransaction } from "./summary"

let n = 0
function tx(fields: Partial<MoneyTransaction>): MoneyTransaction {
  n += 1
  return {
    id: `t${n}`,
    accountId: "main",
    accountName: "Main",
    currency: "CZK",
    categoryId: null,
    categoryName: null,
    amountMinor: 0,
    occurredOn: "2026-03-01",
    note: "",
    tags: [],
    transferId: null,
    ...fields,
  }
}

describe("the year's money from Budget", () => {
  const salary = tx({ amountMinor: 3_000_000, categoryId: "c-salary", categoryName: "Salary", tags: ["salary"] })
  const tips = tx({ amountMinor: 450_000, accountId: "cash", accountName: "Cash", categoryId: "c-tips", categoryName: "Tips", tags: ["Tips", "#tips"] })
  const eur = tx({ amountMinor: 10_000, currency: "EUR", baseAmount: { minor: 250_000 }, categoryName: "Salary", categoryId: "c-salary" })
  const noRate = tx({ amountMinor: 5_000, currency: "GBP", baseAmount: null })
  const transfer = tx({ amountMinor: 1_000_000, transferId: "x" })
  const lastYear = tx({ amountMinor: 999_999, occurredOn: "2025-12-31" })
  const gift = tx({ amountMinor: -100_000, tags: ["tax-donation"], note: "Red Cross" })
  const gift2 = tx({ amountMinor: -50_000, tags: ["TAX-DONATION"], occurredOn: "2026-01-05" })
  const pension = tx({ amountMinor: -300_000, tags: ["tax-pension"] })
  const odd = tx({ amountMinor: -20_000, tags: ["tax-other"] })
  const coffee = tx({ amountMinor: -9_000, tags: ["coffee"] })

  const money = summarize(2026, [salary, tips, eur, noRate, transfer, lastYear, gift, gift2, pension, odd, coffee], "CZK", new Set([gift2.id]))

  it("totals money in by account, category and tag in the base currency, without transfers or other years", () => {
    expect(money.income.totalMinor).toBe(3_000_000 + 450_000 + 250_000)
    expect(money.income.byCategory.map((c) => [c.label, c.minor])).toEqual([
      ["Salary", 3_250_000],
      ["Tips", 450_000],
    ])
    expect(money.income.byAccount.map((a) => a.label)).toEqual(["Main", "Cash"])
    // "Tips" and "#tips" are the same tag, counted once.
    expect(money.income.byTag).toEqual([
      { key: "salary", label: "#salary", minor: 3_000_000, count: 1 },
      { key: "tips", label: "#tips", minor: 450_000, count: 1 },
    ])
    expect(money.unconverted).toEqual([{ currency: "GBP", minor: 5_000 }])
  })

  it("lists tagged candidate deductions, leaving out the excluded ones from the totals", () => {
    const donations = money.deductions.find((g) => g.tag === "tax-donation")!
    expect(donations.candidates.map((c) => [c.id, c.excluded])).toEqual([
      [gift2.id, true],
      [gift.id, false],
    ])
    expect(donations.includedMinor).toBe(100_000)
    expect(donations.includedCount).toBe(1)
    expect(money.deductions.map((g) => g.tag)).toEqual(["tax-donation", "tax-pension", "tax-other"])
    expect(money.deductions.at(-1)).toMatchObject({ label: "#tax-other", rule: null, includedMinor: 20_000 })
    expect(totalsByRule(money)).toEqual({ donations: 100_000, retirement: 300_000 })
  })
})
