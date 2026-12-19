// Goals as osbot shows them: one line per goal on the /goals card (with +1 and
// Set… for a goal that counts a number), and the short summary in the morning
// brief and the weekly review. Pure, unit-tested in goals.test.ts.

import { pace, percent, progressLabel, type Pace } from "@/modules/goals/lib/progress"
import type { Goal } from "@/modules/goals/schema"

export type BotGoal = {
  id: string
  title: string
  /** "12 of 20 books", "3 of 8 tasks", "No measure yet". */
  label: string
  /** 0–100, null without a measure. */
  percent: number | null
  /** Against the share of the year gone; null without a measure. */
  pace: Pace
  /** Counts its own number (a target), so the bot offers +1 and Set…. */
  measurable: boolean
  current: number
  target: number | null
  unit: string
  url: string
}

/** One goal for the bot; `elapsed` is the share of its year gone (yearElapsed), null for another year. */
export function botGoal(goal: Goal, elapsed: number | null, base: string): BotGoal {
  return {
    id: goal.id,
    title: goal.title,
    label: progressLabel(goal.progress, "en"),
    percent: percent(goal.progress),
    pace: pace(goal.progress, goal.status, elapsed),
    measurable: goal.progress.kind === "target",
    current: goal.currentValue,
    target: goal.targetValue,
    unit: goal.targetUnit,
    url: `${base}/app/goals/${goal.id}`,
  }
}

export type GoalsSummary = {
  /** Active goals this year. */
  active: number
  /** Measured ones keeping up with the year (ahead or on track). */
  onTrack: number
  /** Measured ones behind, most behind first (at most `shown`). */
  behind: { title: string; percent: number }[]
  /** Behind in all, when more than listed. */
  behindCount: number
  url: string
}

/** The brief's and the weekly review's goals line; null without active goals. */
export function goalsSummary(goals: BotGoal[], url: string, shown = 2): GoalsSummary | null {
  if (!goals.length) return null
  const behind = goals
    .filter((g) => g.pace === "behind")
    .sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0))
  return {
    active: goals.length,
    onTrack: goals.filter((g) => g.pace === "ahead" || g.pace === "on-track").length,
    behind: behind.slice(0, shown).map((g) => ({ title: g.title, percent: g.percent ?? 0 })),
    behindCount: behind.length,
    url,
  }
}
