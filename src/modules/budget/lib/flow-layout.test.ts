import { describe, expect, it } from "vitest"
import type { RateBook } from "../fx/convert"
import { moneyFlow, type FlowCategory, type FlowRow } from "./flow"
import { fitLabel, layoutFlow } from "./flow-layout"

const book: RateBook = { days: new Map(), rows: [] }
const cat = (id: string, name: string): FlowCategory => ({ id, name, color: "teal" })
const row = (amountMinor: number, category: FlowCategory, parent: FlowCategory | null = null): FlowRow => ({
  amountMinor,
  currency: "CZK",
  day: "2026-11-01",
  transfer: false,
  category,
  parent,
})
const food = cat("food", "Food")
const flow = moneyFlow(
  [
    row(5_000_000, cat("salary", "Salary")),
    row(300_000, cat("tips", "Tips")),
    row(-1_800_000, cat("housing", "Housing")),
    row(-600_000, cat("groceries", "Groceries"), food),
    row(-100_000, food),
    row(-20_000, cat("fun", "Fun")),
  ],
  { base: "CZK", book, periodLabel: "November 2026" },
)

describe("layoutFlow", () => {
  it("spreads four columns across the width, labels outside", () => {
    const l = layoutFlow(flow, { width: 800, baseHeight: 360, labels: "outside" })
    expect(l.columns).toBe(4)
    const xs = [0, 1, 2, 3].map((c) => l.nodes.find((n) => n.column === c)!.x)
    expect(xs[0]).toBe(132)
    expect(xs[3]! + 10).toBe(800 - 132)
    expect(l.nodes.find((n) => n.id === "in:salary")!.anchor.side).toBe("left")
    expect(l.nodes.find((n) => n.id === "period")!.anchor.side).toBe("top")
    expect(l.nodes.find((n) => n.id === "out:housing")!.anchor.side).toBe("right")
  })

  it("keeps every band equally thick at both ends and nodes within their slots", () => {
    const l = layoutFlow(flow, { width: 800, baseHeight: 360, labels: "outside" })
    const period = l.nodes.find((n) => n.kind === "period")!
    const into = l.links.filter((x) => x.target === "period").reduce((s, x) => s + x.thickness, 0)
    expect(into).toBeCloseTo(period.h, 5)
    // Two-line labels never overlap: centres at least a slot apart in each column.
    for (let c = 0; c < l.columns; c++) {
      const ys = l.nodes.filter((n) => n.column === c).map((n) => n.anchor.y)
      for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(34)
    }
    expect(l.height).toBeGreaterThanOrEqual(360)
  })

  it("drops subcategories and puts labels inside on a phone", () => {
    const l = layoutFlow(flow, { width: 320, baseHeight: 300, labels: "inside", maxColumns: 3 })
    expect(l.columns).toBe(3)
    expect(l.nodes.some((n) => n.column === 3)).toBe(false)
    expect(l.links.some((x) => x.target.startsWith("sub:"))).toBe(false)
    expect(l.nodes.find((n) => n.id === "in:salary")!).toMatchObject({ x: 0, anchor: { side: "right" } })
    const housing = l.nodes.find((n) => n.id === "out:housing")!
    expect(housing.x + housing.w).toBe(320)
    expect(housing.anchor.side).toBe("left")
  })

  it("keeps the period's label above every other label when spending is the tallest column", () => {
    const busy = moneyFlow(
      [
        row(6_500_000, cat("salary", "Salary")),
        row(-1_850_000, cat("housing", "Housing")),
        row(-320_000, cat("utilities", "Utilities")),
        row(-128_000, cat("eating", "Eating out")),
        row(-60_000, cat("transport", "Transport")),
        row(-30_000, cat("subs", "Subscriptions")),
      ],
      { base: "CZK", book, periodLabel: "September 2026", minShare: 0 },
    )
    const l = layoutFlow(busy, { width: 296, baseHeight: 320, labels: "inside", maxColumns: 3 })
    const period = l.nodes.find((n) => n.kind === "period")!
    // A name's first line reaches about 12 px above its anchor.
    for (const n of l.nodes.filter((m) => m.kind !== "period")) expect(n.anchor.y - 13, n.id).toBeGreaterThan(period.anchor.y)
  })

  it("is empty without nodes", () => {
    expect(layoutFlow({ nodes: [], links: [] }, { width: 400, baseHeight: 300, labels: "inside" }).nodes).toEqual([])
  })
})

describe("fitLabel", () => {
  it("shortens long names", () => {
    expect(fitLabel("Food")).toBe("Food")
    expect(fitLabel("A very long category name", 12)).toBe("A very long…")
  })
})
