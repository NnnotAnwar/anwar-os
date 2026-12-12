import { describe, expect, it } from "vitest"
import type { GoalStatus } from "../schema"
import { moveGoal, restoreOrder, withStatus } from "./list-order"

const goal = (id: string, status: GoalStatus = "active") => ({ id, status })
const ids = (list: { id: string }[]) => list.map((g) => g.id)

describe("moveGoal", () => {
  const goals = [goal("a"), goal("b"), goal("c"), goal("d", "done"), goal("e", "dropped")]

  it("swaps a goal with its neighbour among the same status", () => {
    const moved = moveGoal(goals, "b", -1)
    expect(moved && ids(moved.goals)).toEqual(["b", "a", "c", "d", "e"])
    expect(moved?.ids).toEqual(["b", "a", "c"])
  })

  it("can't move past the ends of its group", () => {
    expect(moveGoal(goals, "a", -1)).toBeNull()
    expect(moveGoal(goals, "c", 1)).toBeNull()
    expect(moveGoal(goals, "d", 1)).toBeNull()
    expect(moveGoal(goals, "missing", 1)).toBeNull()
  })

  it("keeps the groups in order: active, done, dropped", () => {
    const mixed = [goal("x", "dropped"), goal("a"), goal("d", "done"), goal("b")]
    expect(ids(moveGoal(mixed, "b", -1)!.goals)).toEqual(["b", "a", "d", "x"])
  })
})

describe("restoreOrder", () => {
  it("undoes a move", () => {
    const goals = [goal("a"), goal("b"), goal("c"), goal("d", "done")]
    const moved = moveGoal(goals, "c", -1)!
    expect(ids(restoreOrder(moved.goals, ["a", "b", "c"]))).toEqual(["a", "b", "c", "d"])
  })

  it("keeps changes made since the move", () => {
    const now = [goal("b"), goal("a", "done"), goal("c")]
    const restored = restoreOrder(now, ["a", "b", "c"])
    expect(restored).toEqual([goal("a", "done"), goal("b"), goal("c")])
  })

  it("skips goals that are gone", () => {
    expect(ids(restoreOrder([goal("c"), goal("a")], ["a", "b", "c"]))).toEqual(["a", "c"])
  })
})

describe("withStatus", () => {
  it("changes one goal and leaves the rest", () => {
    const goals = [goal("a"), goal("b")]
    expect(withStatus(goals, "b", "done")).toEqual([goal("a"), goal("b", "done")])
    expect(goals[1]!.status).toBe("active")
  })
})
