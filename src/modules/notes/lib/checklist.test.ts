import { describe, expect, it } from "vitest"
import { countWords, findTasks, segments, taskProgress, toggleTask } from "./checklist"

const body = "Shopping\n- [ ] Oat milk\n- [x] Eggs\n* [X] Bread\nnot a task [ ]\n- plain bullet"

describe("checklists", () => {
  it("finds task lines in any bullet style", () => {
    expect(findTasks(body)).toEqual([
      { line: 1, done: false, text: "Oat milk" },
      { line: 2, done: true, text: "Eggs" },
      { line: 3, done: true, text: "Bread" },
    ])
  })
  it("toggles only the given line", () => {
    const once = toggleTask(body, 1)
    expect(once.split("\n")[1]).toBe("- [x] Oat milk")
    expect(toggleTask(once, 1)).toBe(body)
    expect(toggleTask(body, 0)).toBe(body)
    expect(toggleTask(body, 99)).toBe(body)
  })
  it("counts progress", () => {
    expect(taskProgress(body)).toEqual({ done: 2, total: 3 })
    expect(taskProgress("no tasks")).toBeNull()
  })
  it("splits text and task runs", () => {
    const s = segments(body)
    expect(s.map((x) => x.kind)).toEqual(["text", "tasks", "text"])
    expect(s[1]!.kind === "tasks" && s[1]!.tasks.length).toBe(3)
  })
})

describe("countWords", () => {
  it("ignores markdown marks", () => {
    expect(countWords("## Hello **world**\n- [ ] buy milk")).toBe(4)
    expect(countWords("")).toBe(0)
    expect(countWords("Přílohy a čísla 2026")).toBe(4)
  })
})

describe("resetTasks", () => {
  it("unticks every task and leaves everything else as written", async () => {
    const { resetTasks } = await import("./checklist")
    expect(resetTasks("Close:\n- [x] lights\n  * [X] till\n- [ ] floor\n- not a task [x]")).toBe("Close:\n- [ ] lights\n  * [ ] till\n- [ ] floor\n- not a task [x]")
  })
})
