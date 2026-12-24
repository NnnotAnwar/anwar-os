import { describe, expect, it } from "vitest"
import { MAX_CHANGES, planList, type Spot } from "./list-plan"

const rows = (...ids: string[]) => new Map<string, Spot>(ids.map((id, i) => [id, { top: i * 50, left: 0 }]))

describe("planList", () => {
  it("slides the rows below a removed one up from where they were", () => {
    const plan = planList(rows("a", "b", "c"), rows("a", "c"))
    expect(plan.leaves).toEqual(["b"])
    expect(plan.enters).toEqual([])
    expect(plan.moves).toEqual([{ row: "c", dx: 0, dy: 50 }])
  })

  it("makes room for an added row", () => {
    const plan = planList(rows("a", "b"), rows("new", "a", "b"))
    expect(plan.enters).toEqual(["new"])
    expect(plan.moves).toEqual([
      { row: "a", dx: 0, dy: -50 },
      { row: "b", dx: 0, dy: -50 },
    ])
  })

  it("crosses over two rows that swap places", () => {
    expect(planList(rows("a", "b"), rows("b", "a")).moves).toEqual([
      { row: "b", dx: 0, dy: 50 },
      { row: "a", dx: 0, dy: -50 },
    ])
  })

  it("fades the first row into an empty list, and the last one out", () => {
    expect(planList(rows(), rows("a")).enters).toEqual(["a"])
    expect(planList(rows("a"), rows()).leaves).toEqual(["a"])
  })

  it("does nothing when nothing moved", () => {
    expect(planList(rows("a", "b"), rows("a", "b"))).toEqual({ moves: [], enters: [], leaves: [] })
  })

  it("doesn't animate a new view: a filter that changes many rows, or replaces them all", () => {
    const many = Array.from({ length: MAX_CHANGES + 1 }, (_, i) => `x${i}`)
    expect(planList(rows("a", ...many), rows("a"))).toEqual({ moves: [], enters: [], leaves: [] })
    expect(planList(rows("a", "b"), rows("c", "d"))).toEqual({ moves: [], enters: [], leaves: [] })
  })
})
