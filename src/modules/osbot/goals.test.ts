import { beforeEach, describe, expect, it, vi } from "vitest"
import { goalProgress } from "@/modules/goals/lib/progress"
import type { Goal } from "@/modules/goals/schema"

// /goals with the goals module's actions faked: which actions run with what,
// and what the bot gets back. db/tests cover the actions themselves.

const state = vi.hoisted(() => ({
  modules: new Set(["goals"]),
  calls: [] as { name: string; input: unknown }[],
  goals: [] as unknown[],
}))

vi.mock("server-only", () => ({}))
vi.mock("@/core/module-actions", () => ({
  hasModule: vi.fn(async (id: string) => state.modules.has(id)),
  runModuleAction: vi.fn(async (_module: string, name: string, input: { id?: string; by?: number; value?: number }) => {
    state.calls.push({ name, input })
    if (name === "list") return state.goals
    const goal = state.goals.find((g) => (g as Goal).id === input.id) as Goal
    const currentValue = name === "logProgress" ? goal.currentValue + input.by! : input.value!
    return make({ ...goal, currentValue })
  }),
}))

const { goalsCard, goalsLine, logGoal, setGoal } = await import("./goals")

function make(fields: Partial<Goal> & { id: string; title: string }): Goal {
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

const ID = "11111111-1111-4111-8111-111111111111"
// 2 Jul 2026 in Prague: half the year gone.
const now = new Date("2026-07-02T10:00:00Z")

beforeEach(() => {
  process.env.BETTER_AUTH_URL = "https://os.example"
  state.modules = new Set(["goals"])
  state.calls = []
  state.goals = [make({ id: ID, title: "Read 20 books", targetValue: 20, targetUnit: "books", currentValue: 12 })]
})

describe("goalsCard", () => {
  it("lists this year's active goals in the owner's zone", async () => {
    const card = await goalsCard("Europe/Prague", now)
    expect(state.calls).toEqual([{ name: "list", input: { year: 2026, status: ["active"] } }])
    expect(card).toMatchObject({ year: 2026, yearPercent: 50, total: 1, url: "https://os.example/app/goals" })
    expect(card.goals[0]).toMatchObject({ id: ID, label: "12 of 20 books", percent: 60, pace: "on-track", measurable: true })
  })

  it("takes the year from the owner's time zone", async () => {
    await goalsCard("Pacific/Kiritimati", new Date("2026-12-31T12:00:00Z"))
    expect(state.calls[0]).toEqual({ name: "list", input: { year: 2027, status: ["active"] } })
  })
})

describe("logging progress", () => {
  it("+1 goes through logProgress and returns the goal and the card", async () => {
    const result = await logGoal({ id: ID, by: 1 }, "Europe/Prague")
    expect(state.calls[0]).toEqual({ name: "logProgress", input: { id: ID, by: 1 } })
    expect(result.goal).toMatchObject({ title: "Read 20 books", label: "13 of 20 books" })
    expect(result.goals).toHaveLength(1)
  })

  it("Set… goes through setProgress", async () => {
    const result = await setGoal({ id: ID, value: 15.5 }, "Europe/Prague")
    expect(state.calls[0]).toEqual({ name: "setProgress", input: { id: ID, value: 15.5 } })
    expect(result.goal.label).toBe("15.5 of 20 books")
  })
})

describe("goalsLine", () => {
  it("summarises the goals for the brief and the weekly review", async () => {
    expect(await goalsLine("Europe/Prague", now)).toEqual({
      active: 1,
      onTrack: 1,
      behind: [],
      behindCount: 0,
      url: "https://os.example/app/goals",
    })
  })

  it("is null without the module or without active goals", async () => {
    state.goals = []
    expect(await goalsLine("Europe/Prague", now)).toBeNull()
    state.modules = new Set()
    expect(await goalsLine("Europe/Prague", now)).toBeNull()
  })
})
