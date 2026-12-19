import { describe, expect, it } from "vitest"
import type { Category } from "@/modules/budget/schema"
import {
  categoryUsage,
  checkEntry,
  compareMonths,
  dayLabel,
  directionOf,
  groupByDay,
  hasSeveralCurrencies,
  pickerCategories,
} from "./mini-budget"

const cat = (id: string, name: string, kind: Category["kind"], extra: Partial<Category> = {}): Category => ({
  id,
  name,
  kind,
  parentId: null,
  color: "accent-500",
  archived: false,
  transactionCount: 0,
  ...extra,
})

describe("categoryUsage", () => {
  it("counts categorised, non-transfer rows and keeps the latest day", () => {
    const usage = categoryUsage([
      { categoryId: "food", occurredOn: "2026-12-01", transferId: null },
      { categoryId: "food", occurredOn: "2026-12-10", transferId: null },
      { categoryId: null, occurredOn: "2026-12-11", transferId: null },
      { categoryId: "fun", occurredOn: "2026-12-12", transferId: "x" },
    ])
    expect(usage).toEqual([{ categoryId: "food", uses: 2, lastUsedAt: "2026-12-10" }])
  })
})

describe("pickerCategories", () => {
  const categories = [
    cat("food", "Food", "expense"),
    cat("cafe", "Cafes", "expense", { parentId: "food" }),
    cat("fun", "Fun", "expense"),
    cat("old", "Old", "expense", { archived: true }),
    cat("salary", "Salary", "income"),
  ]

  it("lists one kind, most used first, with parent names", () => {
    const usage = [
      { categoryId: "fun", uses: 3, lastUsedAt: "2026-12-01" },
      { categoryId: "cafe", uses: 3, lastUsedAt: "2026-12-05" },
    ]
    const picked = pickerCategories(categories, usage, "expense")
    expect(picked.map((c) => c.id)).toEqual(["cafe", "fun", "food"])
    expect(picked[0]).toMatchObject({ parentName: "Food", uses: 3 })
    expect(pickerCategories(categories, [], "income").map((c) => c.id)).toEqual(["salary"])
  })
})

describe("checkEntry", () => {
  it("signs the amount by direction", () => {
    expect(checkEntry("250", "out")).toEqual({ ok: true, amountMinor: -25000 })
    expect(checkEntry("1 234,50", "in")).toEqual({ ok: true, amountMinor: 123450 })
    expect(checkEntry("-89.90", "out")).toEqual({ ok: true, amountMinor: -8990 })
  })

  it("explains what's wrong", () => {
    expect(checkEntry(" ", "out")).toMatchObject({ ok: false, error: "Enter an amount." })
    expect(checkEntry("abc", "out")).toMatchObject({ ok: false })
    expect(checkEntry("0", "in")).toMatchObject({ ok: false, error: "Enter an amount above zero." })
  })

  it("reads the direction back from a saved amount", () => {
    expect(directionOf(-1)).toBe("out")
    expect(directionOf(100)).toBe("in")
  })
})

describe("hasSeveralCurrencies", () => {
  it("is true only with two or more currencies", () => {
    expect(hasSeveralCurrencies([{ currency: "CZK" }, { currency: "CZK" }])).toBe(false)
    expect(hasSeveralCurrencies([{ currency: "CZK" }, { currency: "EUR" }])).toBe(true)
    expect(hasSeveralCurrencies([])).toBe(false)
  })
})

describe("dayLabel and groupByDay", () => {
  it("names today and yesterday", () => {
    expect(dayLabel("2026-12-19", "2026-12-19")).toBe("Today")
    expect(dayLabel("2026-12-18", "2026-12-19")).toBe("Yesterday")
    expect(dayLabel("2026-12-01", "2026-12-19", "en-GB")).toBe("1 Dec")
  })

  it("groups consecutive rows of one day", () => {
    const groups = groupByDay([
      { id: "a", occurredOn: "2026-12-19" },
      { id: "b", occurredOn: "2026-12-19" },
      { id: "c", occurredOn: "2026-12-17" },
    ])
    expect(groups.map((g) => [g.day, g.rows.map((r) => r.id)])).toEqual([
      ["2026-12-19", ["a", "b"]],
      ["2026-12-17", ["c"]],
    ])
  })
})

describe("compareMonths", () => {
  it("gives the change against last month", () => {
    expect(compareMonths(12000, 10000)).toEqual({ diffMinor: 2000, percent: 20, trend: "more" })
    expect(compareMonths(5000, 10000)).toEqual({ diffMinor: -5000, percent: 50, trend: "less" })
    expect(compareMonths(0, 0)).toEqual({ diffMinor: 0, percent: null, trend: "same" })
    expect(compareMonths(100, 0)).toMatchObject({ percent: null, trend: "more" })
  })
})
