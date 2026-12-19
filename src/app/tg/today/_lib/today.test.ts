import { describe, expect, it } from "vitest"
import { addIsoDays, canStep, daysBetween, lateLabel, replaceById, splitByDue, stillAhead, streakLabel } from "./today"

describe("addIsoDays", () => {
  it("crosses months, years and leap days", () => {
    expect(addIsoDays("2026-12-19", 1)).toBe("2026-12-20")
    expect(addIsoDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addIsoDays("2028-02-28", 1)).toBe("2028-02-29")
    expect(addIsoDays("2026-03-01", -1)).toBe("2026-02-28")
  })
})

describe("daysBetween", () => {
  it("counts calendar days", () => {
    expect(daysBetween("2026-12-17", "2026-12-19")).toBe(2)
    expect(daysBetween("2026-12-19", "2026-12-19")).toBe(0)
    expect(daysBetween("2026-12-20", "2026-12-19")).toBe(-1)
  })
})

describe("splitByDue", () => {
  it("puts earlier days in overdue and keeps the order", () => {
    const tasks = [
      { id: "a", dueDate: "2026-12-10" },
      { id: "b", dueDate: "2026-12-19" },
      { id: "c", dueDate: "2026-12-18" },
      { id: "d", dueDate: null },
    ]
    const split = splitByDue(tasks, "2026-12-19")
    expect(split.overdue.map((t) => t.id)).toEqual(["a", "c"])
    expect(split.today.map((t) => t.id)).toEqual(["b", "d"])
  })
})

describe("lateLabel", () => {
  it("says how late a task is", () => {
    expect(lateLabel("2026-12-18", "2026-12-19")).toBe("Yesterday")
    expect(lateLabel("2026-12-15", "2026-12-19")).toBe("4 days late")
    expect(lateLabel("2026-12-19", "2026-12-19")).toBeNull()
    expect(lateLabel(null, "2026-12-19")).toBeNull()
  })
})

describe("stillAhead", () => {
  it("drops timed events that are over and keeps all-day ones", () => {
    const now = new Date("2026-12-19T12:00:00Z")
    const events = [
      { id: "past", allDay: false, end: "2026-12-19T11:00:00Z" },
      { id: "now", allDay: false, end: "2026-12-19T12:30:00Z" },
      { id: "day", allDay: true, end: "2026-12-19T00:00:00Z" },
    ]
    expect(stillAhead(events, now).map((e) => e.id)).toEqual(["now", "day"])
  })
})

describe("streakLabel", () => {
  it("reads naturally", () => {
    expect(streakLabel(0)).toBe("")
    expect(streakLabel(1)).toBe("1 day")
    expect(streakLabel(12)).toBe("12-day streak")
  })
})

describe("canStep", () => {
  it("only steps active goals with a number target", () => {
    expect(canStep({ status: "active", progress: { kind: "target" } })).toBe(true)
    expect(canStep({ status: "active", progress: { kind: "tasks" } })).toBe(false)
    expect(canStep({ status: "done", progress: { kind: "target" } })).toBe(false)
  })
})

describe("replaceById", () => {
  it("swaps one item in place", () => {
    expect(replaceById([{ id: "a", v: 1 }, { id: "b", v: 2 }], { id: "b", v: 3 })).toEqual([
      { id: "a", v: 1 },
      { id: "b", v: 3 },
    ])
  })
})
