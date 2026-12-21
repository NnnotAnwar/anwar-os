import { describe, expect, it } from "vitest"
import type { DayTask } from "../schema"
import { dayItemHref, dayItemLabel, sortDayTasks } from "./day-task"

const task = (over: Partial<DayTask>): DayTask => ({ id: "t", title: "Task", date: "2026-12-24", time: null, done: false, highPriority: false, ...over })

describe("day items", () => {
  const birthday = task({ id: "birthday-p1-2026-12-24", title: "Anna's birthday", birthday: { age: 30 }, href: "/app/people/p1" })

  it("put birthdays first, then overdue, timed and done tasks", () => {
    const list = [
      task({ id: "done", done: true }),
      task({ id: "10", time: "10:00" }),
      birthday,
      task({ id: "late", overdueSince: "2026-12-20" }),
    ]
    expect(sortDayTasks(list).map((t) => t.id)).toEqual([birthday.id, "late", "10", "done"])
  })

  it("open a birthday at the person and a task in Tasks", () => {
    expect(dayItemHref(birthday)).toBe("/app/people/p1")
    expect(dayItemHref(task({ id: "abc" }))).toBe("/app/tasks?task=abc")
    expect(dayItemLabel(birthday)).toBe("Open Anna's birthday")
    expect(dayItemLabel(task({ title: "Pay rent" }))).toBe("Open task Pay rent")
  })
})
