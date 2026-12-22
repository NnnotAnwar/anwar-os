import { describe, expect, it } from "vitest"
import type { RateBook } from "../fx/convert"
import { FROM_SAVINGS, GENERAL, groupSmall, moneyFlow, OTHER, SAVED, sharePercent, UNCATEGORISED, type FlowCategory, type FlowRow, type MoneyFlow } from "./flow"

const cat = (id: string, name: string, color: string | null = "teal"): FlowCategory => ({ id, name, color })
const salary = cat("salary", "Salary", "accent-500")
const tips = cat("tips", "Tips", "amber")
const side = cat("side", "Side income", "teal")
const food = cat("food", "Food", "teal")
const groceries = cat("groceries", "Groceries", "teal")
const bakery = cat("bakery", "Bakery", "teal")
const housing = cat("housing", "Housing", "accent-700")
const transport = cat("transport", "Transport", "sky")
const fun = cat("fun", "Fun", "accent-300")

function row(amountMinor: number, category: FlowCategory | null, extra: Partial<FlowRow> = {}): FlowRow {
  return { amountMinor, currency: "CZK", day: "2026-11-20", transfer: false, category, parent: null, ...extra }
}
const sub = (amountMinor: number, child: FlowCategory, parent: FlowCategory, extra: Partial<FlowRow> = {}) => row(amountMinor, child, { parent, ...extra })

const emptyBook: RateBook = { days: new Map(), rows: [] }
const book: RateBook = {
  days: new Map([
    ["2026-11-20", "2026-11-20"],
    ["2026-11-21", "2026-11-20"],
  ]),
  rows: [
    { source: "daily", validOn: "2026-11-20", currency: "EUR", units: 1, rate: "24.47" },
    { source: "daily", validOn: "2026-11-20", currency: "USD", units: 1, rate: "22.262" },
  ],
}

const flow = (rows: FlowRow[], options: Partial<Parameters<typeof moneyFlow>[1]> = {}) =>
  moneyFlow(rows, { base: "CZK", book: emptyBook, periodLabel: "November 2026", ...options })

const node = (f: MoneyFlow, id: string) => f.nodes.find((n) => n.id === id)
const sumLinks = (f: MoneyFlow, pick: (l: MoneyFlow["links"][number]) => boolean) => f.links.filter(pick).reduce((s, l) => s + l.valueMinor, 0)

/** Every node's links in and out add up to its value. */
function expectBalanced(f: MoneyFlow) {
  for (const n of f.nodes) {
    const inflow = sumLinks(f, (l) => l.target === n.id)
    const outflow = sumLinks(f, (l) => l.source === n.id)
    if (n.column > 0) expect(inflow, `into ${n.id}`).toBe(n.valueMinor)
    if (outflow > 0 || n.column < 2) expect(outflow, `out of ${n.id}`).toBe(n.valueMinor)
  }
}

describe("moneyFlow", () => {
  it("runs income → period → spending, with the rest saved", () => {
    const f = flow([row(5_000_000, salary), row(300_000, tips), row(-1_800_000, housing), row(-700_000, food), row(-400_000, transport)])
    expect(f.incomeMinor).toBe(5_300_000)
    expect(f.expenseMinor).toBe(2_900_000)
    expect(f.netMinor).toBe(2_400_000)
    expect(f.nodes.map((n) => [n.id, n.column, n.valueMinor])).toEqual([
      ["in:salary", 0, 5_000_000],
      ["in:tips", 0, 300_000],
      ["period", 1, 5_300_000],
      ["out:housing", 2, 1_800_000],
      ["out:food", 2, 700_000],
      ["out:transport", 2, 400_000],
      ["saved", 2, 2_400_000],
    ])
    expect(node(f, "period")!.label).toBe("November 2026")
    expect(node(f, "saved")!.label).toBe(SAVED)
    expect(node(f, "in:tips")!.color).toBe("amber")
    expect(node(f, "out:food")!.categoryId).toBe("food")
    expectBalanced(f)
  })

  it("leaves transfers between own accounts out", () => {
    const f = flow([
      row(5_000_000, salary),
      row(-1_000_000, housing),
      row(-2_000_000, null, { transfer: true }),
      row(2_000_000, null, { transfer: true }),
      row(-50_000, food, { transfer: true }),
    ])
    expect(f.incomeMinor).toBe(5_000_000)
    expect(f.expenseMinor).toBe(1_000_000)
    expect(f.nodes.map((n) => n.id)).toEqual(["in:salary", "period", "out:housing", "saved"])
  })

  it("draws from savings when spending was larger than income", () => {
    const f = flow([row(1_000_000, salary), row(-1_500_000, housing), row(-300_000, food)])
    expect(f.netMinor).toBe(-800_000)
    const fromSavings = node(f, "from-savings")!
    expect(fromSavings).toMatchObject({ label: FROM_SAVINGS, column: 0, kind: "fromSavings", valueMinor: 800_000 })
    expect(node(f, "saved")).toBeUndefined()
    expect(node(f, "period")!.valueMinor).toBe(1_800_000)
    expectBalanced(f)
  })

  it("has neither balance node when income and spending match", () => {
    const f = flow([row(1_000_000, salary), row(-1_000_000, housing)])
    expect(f.nodes.map((n) => n.id)).toEqual(["in:salary", "period", "out:housing"])
  })

  it("converts other currencies at their day's ČNB rate and keeps what has no rate apart", () => {
    const f = flow(
      [
        row(5_000_000, salary),
        // 12.99 EUR × 24.47 = 317.8653 → 317.87 CZK
        row(-1299, food, { currency: "EUR", day: "2026-11-21" }),
        // 100 USD × 22.262 = 2 226.20 CZK, income
        row(10_000, side, { currency: "USD" }),
        // No rate for KZT: left out.
        row(-500_000, fun, { currency: "KZT" }),
        row(20_000, side, { currency: "KZT" }),
      ],
      { book },
    )
    expect(node(f, "out:food")!.valueMinor).toBe(31_787)
    expect(node(f, "in:side")!.valueMinor).toBe(222_620)
    expect(node(f, "out:fun")).toBeUndefined()
    expect(f.incomeMinor).toBe(5_222_620)
    expect(f.expenseMinor).toBe(31_787)
    expect(f.unconverted).toEqual([{ currency: "KZT", incomeMinor: 20_000, expenseMinor: 500_000 }])
    expect(f.fx.converted).toEqual(["EUR", "USD"])
    expect(f.fx.unavailable).toEqual(["KZT"])
    expect(f.fx.rateOn).toBe("2026-11-20")
    expectBalanced(f)
  })

  it("converts into a base other than CZK", () => {
    // 1 000 CZK into EUR at 24.47: 40.866… → 40.87
    const f = flow([row(100_000, salary), row(-100_000, food)], { base: "EUR", book: { ...book } })
    expect(f.incomeMinor).toBe(4087)
    expect(f.expenseMinor).toBe(4087)
  })

  it("groups tiny flows into Other, keeping what it holds", () => {
    const small = ["Gifts", "Books", "Haircut"].map((name, i) => cat(`s${i}`, name))
    const f = flow([
      row(10_000_000, salary),
      row(-4_000_000, housing),
      row(-3_000_000, food),
      row(-50_000, small[0]!),
      row(-40_000, small[1]!),
      row(-30_000, small[2]!),
    ])
    const other = node(f, "out:other")!
    expect(other).toMatchObject({ label: OTHER, kind: "other", valueMinor: 120_000, column: 2 })
    expect(other.members).toEqual([
      { label: "Gifts", valueMinor: 50_000 },
      { label: "Books", valueMinor: 40_000 },
      { label: "Haircut", valueMinor: 30_000 },
    ])
    expect(f.nodes.filter((n) => n.column === 2).map((n) => n.id)).toEqual(["out:housing", "out:food", "out:other", "saved"])
    expect(f.expenseMinor).toBe(7_120_000)
    expectBalanced(f)
  })

  it("keeps a single small flow under its own name", () => {
    const f = flow([row(1_000_000, salary), row(-900_000, housing), row(-5_000, fun)])
    expect(f.nodes.map((n) => n.id)).toContain("out:fun")
    expect(node(f, "out:other")).toBeUndefined()
  })

  it("never puts more than maxPerColumn nodes in a column", () => {
    const many = Array.from({ length: 12 }, (_, i) => cat(`c${i}`, `Category ${i}`))
    const f = flow([row(10_000_000, salary), ...many.map((c, i) => row(-(500_000 - i * 1000), c))], { maxPerColumn: 6 })
    const outColumn = f.nodes.filter((n) => n.column === 2)
    expect(outColumn).toHaveLength(6)
    expect(outColumn.at(-2)!.id).toBe("out:other")
    expect(outColumn.at(-1)!.id).toBe("saved")
    expect(node(f, "out:other")!.members).toHaveLength(8)
    expectBalanced(f)
  })

  it("folds a real category named Other into the group", () => {
    const otherCat = cat("other-cat", "Other", "slate")
    const f = flow([
      row(1_000_000, salary),
      row(-500_000, housing),
      row(-100_000, otherCat),
      row(-5_000, cat("a", "A")),
      row(-4_000, cat("b", "B")),
    ])
    expect(f.nodes.filter((n) => n.label === OTHER)).toHaveLength(1)
    expect(node(f, "out:other")!.members!.map((m) => m.label)).toEqual(["Other", "A", "B"])
  })

  it("splits spending into subcategories, rolling them up into the parent", () => {
    const f = flow([row(2_000_000, salary), sub(-300_000, groceries, food), sub(-100_000, bakery, food), row(-50_000, food), row(-900_000, housing)])
    expect(node(f, "out:food")!.valueMinor).toBe(450_000)
    const details = f.nodes.filter((n) => n.column === 3)
    expect(details.map((n) => [n.id, n.label, n.valueMinor])).toEqual([
      ["sub:food:groceries", "Groceries", 300_000],
      ["sub:food:bakery", "Bakery", 100_000],
      ["sub:food:none", GENERAL, 50_000],
    ])
    // Housing has no subcategories: it ends in the third column.
    expect(f.links.some((l) => l.source === "out:housing")).toBe(false)
    expectBalanced(f)

    const flat = flow([row(2_000_000, salary), sub(-300_000, groceries, food), row(-50_000, food)], { details: false })
    expect(flat.nodes.some((n) => n.column === 3)).toBe(false)
    expect(node(flat, "out:food")!.valueMinor).toBe(350_000)
  })

  it("rolls income subcategories up and names what has no category", () => {
    const bonus = cat("bonus", "Bonus")
    const f = flow([row(100_000, bonus, { parent: salary }), row(50_000, salary), row(20_000, null), row(-10_000, null)])
    expect(node(f, "in:salary")!.valueMinor).toBe(150_000)
    expect(node(f, "in:none")!.label).toBe(UNCATEGORISED)
    expect(node(f, "out:none")!.label).toBe(UNCATEGORISED)
    expect(node(f, "out:none")!.color).toBeNull()
  })

  it("takes a refund off its category's spending, as the overview does", () => {
    const f = flow([row(1_000_000, salary), row(-200_000, food), row(30_000, food)])
    expect(f.incomeMinor).toBe(1_000_000)
    expect(f.expenseMinor).toBe(170_000)
    expect(node(f, "out:food")!.valueMinor).toBe(170_000)
    expect(node(f, "in:food")).toBeUndefined()
    expectBalanced(f)
  })

  it("counts a refund larger than the period's spending as money in, and a correction off income", () => {
    const f = flow([row(1_000_000, salary), row(-50_000, salary), row(-100_000, food), row(250_000, food), row(-80_000, housing)])
    expect(node(f, "in:salary")!.valueMinor).toBe(950_000)
    expect(node(f, "in:food")!.valueMinor).toBe(150_000)
    expect(node(f, "out:food")).toBeUndefined()
    expect(f.incomeMinor).toBe(1_100_000)
    expect(f.expenseMinor).toBe(80_000)
    expectBalanced(f)
  })

  it("nets subcategories and splits a category only when each of them is spending", () => {
    const f = flow([row(1_000_000, salary), sub(-300_000, groceries, food), sub(-100_000, bakery, food), sub(20_000, bakery, food)])
    expect(node(f, "out:food")!.valueMinor).toBe(380_000)
    expect(node(f, "sub:food:bakery")!.valueMinor).toBe(80_000)
    expectBalanced(f)
    const g = flow([row(1_000_000, salary), sub(-300_000, groceries, food), sub(50_000, bakery, food)])
    expect(node(g, "out:food")!.valueMinor).toBe(250_000)
    expect(g.nodes.filter((n) => n.column === 3)).toEqual([])
    expectBalanced(g)
  })

  it("doesn't net uncategorised money in against uncategorised spending", () => {
    const f = flow([row(100_000, null), row(-40_000, null)])
    expect(node(f, "in:none")!.valueMinor).toBe(100_000)
    expect(node(f, "out:none")!.valueMinor).toBe(40_000)
  })

  it("is empty when nothing moved, and income-only when nothing was spent", () => {
    const empty = flow([row(-1_000_000, null, { transfer: true })])
    expect(empty.nodes).toEqual([])
    expect(empty.links).toEqual([])
    expect(empty.incomeMinor + empty.expenseMinor).toBe(0)

    const incomeOnly = flow([row(1_000_000, salary)])
    expect(incomeOnly.expenseMinor).toBe(0)
    expect(incomeOnly.nodes.map((n) => n.id)).toEqual(["in:salary", "period", "saved"])
  })
})

describe("groupSmall", () => {
  const b = (label: string, valueMinor: number) => ({ key: label, label, color: null, categoryId: null, valueMinor })

  it("makes room for Other within the limit", () => {
    const items = Array.from({ length: 9 }, (_, i) => b(`c${i}`, 100 - i))
    const { kept, grouped } = groupSmall(items, 0, 8)
    expect(kept).toHaveLength(7)
    expect(grouped).toHaveLength(2)
  })

  it("keeps everything when it fits", () => {
    const items = Array.from({ length: 8 }, (_, i) => b(`c${i}`, 100 - i))
    expect(groupSmall(items, 0, 8).grouped).toEqual([])
  })
})

describe("sharePercent", () => {
  it("rounds and marks tiny shares", () => {
    expect(sharePercent(1, 3)).toBe("33")
    expect(sharePercent(1, 1000)).toBe("<1")
    expect(sharePercent(0, 1000)).toBe("0")
    expect(sharePercent(5, 0)).toBe("0")
  })
})
