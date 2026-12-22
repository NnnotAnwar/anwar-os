"use client"

import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Plus } from "@/components/icons"
import { haptic } from "@/components/telegram/web-app"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { percent, progressLabel } from "@/modules/goals/lib/progress"
import type { Goal } from "@/modules/goals/schema"
import { logGoalProgress } from "@/modules/goals/server-actions"
import { canStep, replaceById } from "../_lib/today"
import { Empty } from "./bits"

/**
 * Active goals with a progress bar each. A goal that counts a number (books,
 * runs…) gets a +1; the toast offers Undo (a −1). Goals measured by their
 * tasks move as those tasks are done.
 */
export function GoalList({ goals: initial, locale }: { goals: Goal[]; locale: string }) {
  const router = useRouter()
  // Server props, with each step's answer laid over them until the refresh lands.
  const [prev, setPrev] = useState(initial)
  const [goals, setGoals] = useState(initial)
  if (prev !== initial) {
    setPrev(initial)
    setGoals(initial)
  }
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [, start] = useTransition()

  function step(goal: Goal, by: 1 | -1) {
    if (pendingId) return
    haptic(by > 0 ? "success" : "light")
    setPendingId(goal.id)
    start(async () => {
      const result = await safeAction(() => logGoalProgress({ id: goal.id, by }))
      setPendingId(null)
      if (!result.ok) {
        haptic("error")
        toast.error(result.error)
        return
      }
      setGoals((list) => replaceById(list, result.goal))
      router.refresh()
      if (by > 0) {
        toast.success(`${goal.title}: ${progressLabel(result.goal.progress, locale)}`, {
          action: { label: "Undo", onClick: () => step(result.goal, -1) },
        })
      }
    })
  }

  if (goals.length === 0) return <Empty>No active goals this year. Set some in the full app.</Empty>

  return (
    <ul className="grid gap-2.5">
      {goals.map((goal) => {
        const pct = percent(goal.progress)
        const stepper = canStep(goal)
        return (
          <li key={goal.id} className="glass flex items-center gap-3 rounded-xl py-3 pr-2 pl-4">
            <div className="grid min-w-0 flex-1 gap-1.5">
              <p className="text-body-strong break-words">{goal.title}</p>
              <span aria-hidden className="block h-1.5 w-full overflow-hidden rounded-full bg-track">
                <span
                  className="block h-full rounded-full bg-accent-500 transition-[width] duration-300"
                  style={{ width: `${pct ?? 0}%` }}
                />
              </span>
              <p className="text-caption flex justify-between gap-2 text-muted-foreground tabular-nums">
                <span>{progressLabel(goal.progress, locale)}</span>
                {pct !== null && <span>{pct}%</span>}
              </p>
            </div>
            {stepper && (
              <button
                type="button"
                onClick={() => step(goal, 1)}
                disabled={pendingId === goal.id}
                aria-label={`Add 1 to ${goal.title}`}
                className={cn(
                  "text-small inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-0.5 rounded-lg bg-secondary px-3 font-medium text-secondary-foreground tabular-nums outline-none transition focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 motion-safe:active:scale-[0.96]",
                )}
              >
                <Plus className="size-3.5" aria-hidden />1
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
