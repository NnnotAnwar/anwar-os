import "server-only"
import { z } from "zod"
import { hasModule, runModuleAction } from "@/core/module-actions"
import { calendarDate } from "@/lib/time"
import { yearElapsed } from "@/modules/goals/lib/progress"
import type { Goal } from "@/modules/goals/schema"
import { botGoal, goalsSummary, type BotGoal, type GoalsSummary } from "./lib/goals"

// osbot's /goals: this year's active goals with their progress, and +1 / Set…
// for the ones that count a number, logged through the goals module's own
// actions (logProgress, setProgress). Runs inside actAs(owner) (api.ts).

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** The card shows this many; more live in the app. */
const SHOWN = 10

export type GoalsCard = {
  year: number
  /** Share of the year gone, 0–100 (the pace goals are measured against). */
  yearPercent: number
  goals: BotGoal[]
  /** Active goals in all, when there are more than listed. */
  total: number
  url: string
}

/** This year's active goals in the owner's order (the year in their time zone), with their pace. */
async function activeGoals(timezone: string, now: Date) {
  const today = calendarDate(now, timezone)
  const elapsed = yearElapsed(today)
  const goals = await runModuleAction<Goal[]>("goals", "list", { year: today.year, status: ["active"] })
  const base = baseUrl()
  return { year: today.year, elapsed, goals: goals.map((goal) => botGoal(goal, elapsed, base)), url: `${base}/app/goals` }
}

export async function goalsCard(timezone: string, now = new Date()): Promise<GoalsCard> {
  const { year, elapsed, goals, url } = await activeGoals(timezone, now)
  return { year, yearPercent: Math.round(elapsed * 100), goals: goals.slice(0, SHOWN), total: goals.length, url }
}

export const goalLogInput = z.object({
  id: z.uuid(),
  by: z.number().finite().min(-1_000_000).max(1_000_000).refine((n) => n !== 0, "Log a step other than zero."),
})
export const goalSetInput = z.object({ id: z.uuid(), value: z.number().finite().min(0).max(1_000_000_000) })

/** +1 (or any step) on a goal, then the card to redraw, with the goal as it stands now. */
export async function logGoal(input: z.infer<typeof goalLogInput>, timezone: string) {
  const goal = await runModuleAction<Goal>("goals", "logProgress", input)
  return { goal: botGoal(goal, null, baseUrl()), ...(await goalsCard(timezone)) }
}

/** Set… : where a goal stands now, then the card to redraw. */
export async function setGoal(input: z.infer<typeof goalSetInput>, timezone: string) {
  const goal = await runModuleAction<Goal>("goals", "setProgress", input)
  return { goal: botGoal(goal, null, baseUrl()), ...(await goalsCard(timezone)) }
}

/** The goals line of the morning brief and the weekly review; null without the module or active goals. */
export async function goalsLine(timezone: string, now = new Date()): Promise<GoalsSummary | null> {
  if (!(await hasModule("goals"))) return null
  const { goals, url } = await activeGoals(timezone, now)
  return goalsSummary(goals, url)
}
