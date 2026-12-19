import { describe, expect, it } from "vitest"
import { goalProgress } from "@/modules/goals/lib/progress"
import type { Goal } from "@/modules/goals/schema"
import { botGoal, goalsSummary } from "./goals"

function goal(fields: Partial<Goal> & { id: string; title: string }): Goal {
  const base = {
    year: 2026,
    why: "",
    targetValue: null,
    targetUnit: "",
    currentValue: 0,
    status: "active" as const,
    sortOrder: 1,
    tasksDone: 0,
    tasksTotal: 0,
    projectCount: 0,
    showOnNow: false,
    createdAt: "",
    updatedAt: "",
    ...fields,
  }
  return { ...base, progress: goalProgress(base) }
}

const books = goal({ id: "g1", title: "Read 20 books", targetValue: 20, targetUnit: "books", currentValue: 12 })
const run = goal({ id: "g2", title: "Run 1000 km", targetValue: 1000, targetUnit: "km", currentValue: 950 })
const site = goal({ id: "g3", title: "Ship the site", tasksDone: 1, tasksTotal: 8 })
const vague = goal({ id: "g4", title: "Be kind" })

describe("botGoal", () => {
  it("measures a target goal and offers its number", () => {
    expect(botGoal(books, 0.97, "https://os.example")).toEqual({
      id: "g1",
      title: "Read 20 books",
      label: "12 of 20 books",
      percent: 60,
      pace: "behind",
      measurable: true,
      current: 12,
      target: 20,
      unit: "books",
      url: "https://os.example/app/goals/g1",
    })
  })

  it("measures by tasks without a number, and not at all without either", () => {
    expect(botGoal(site, 0.5, "")).toMatchObject({ label: "1 of 8 tasks", percent: 13, pace: "behind", measurable: false })
    expect(botGoal(vague, 0.5, "")).toMatchObject({ label: "No measure yet", percent: null, pace: null, measurable: false })
    expect(botGoal(books, null, "").pace).toBeNull()
  })
})

describe("goalsSummary", () => {
  it("counts the ones on track and lists the furthest behind first", () => {
    const goals = [books, run, site, vague].map((g) => botGoal(g, 0.97, "https://os.example"))
    expect(goalsSummary(goals, "https://os.example/app/goals")).toEqual({
      active: 4,
      onTrack: 1,
      behind: [
        { title: "Ship the site", percent: 13 },
        { title: "Read 20 books", percent: 60 },
      ],
      behindCount: 2,
      url: "https://os.example/app/goals",
    })
    expect(goalsSummary(goals, "u", 1)?.behind).toEqual([{ title: "Ship the site", percent: 13 }])
  })

  it("is null without goals", () => {
    expect(goalsSummary([], "u")).toBeNull()
  })
})
