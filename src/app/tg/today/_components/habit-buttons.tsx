"use client"

import { Check } from "@/components/icons"
import { haptic } from "@/components/telegram/web-app"
import { cn } from "@/lib/utils"
import { StreakBadge, useHabitToggle } from "@/modules/habits/components/habit-check"
import type { TodayHabit } from "@/modules/habits/schema"
import { streakLabel } from "../_lib/today"
import { Empty } from "./bits"

/**
 * Today's habits as big tiles: one tap checks a habit off (or undoes it), the
 * streak updates from the server's answer (useHabitToggle, shared with the
 * app's Today widget). A tap is for `date`, the day shown: a screen left open
 * past midnight ticks the evening's habit, not the new day's.
 */
export function HabitButtons({ habits, date }: { habits: TodayHabit[]; date: string }) {
  const { stateOf, toggle } = useHabitToggle(habits)

  if (habits.length === 0) return <Empty>No habits for today. Add some in the full app.</Empty>

  const done = habits.filter((habit) => stateOf(habit, date).done).length

  return (
    <div className="grid gap-3">
      <p className="text-small px-1 text-muted-foreground tabular-nums" aria-live="polite">
        {done === habits.length ? "All done for today." : `${done} of ${habits.length} done`}
      </p>
      <ul className="grid grid-cols-2 gap-2.5" aria-label="Today's habits">
        {habits.map((habit) => {
          const state = stateOf(habit, date)
          return (
            <li key={habit.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={state.done}
                aria-label={`${habit.name}${state.current ? `, ${streakLabel(state.current)}` : ""}`}
                onClick={() => {
                  haptic(state.done ? "light" : "success")
                  toggle(habit, date)
                }}
                className={cn(
                  "grid min-h-24 w-full content-between gap-2 rounded-xl border p-3 text-left outline-none transition-colors duration-150 focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:active:scale-[0.98]",
                  state.done
                    ? "border-primary bg-primary text-primary-foreground"
                    : "glass border-transparent",
                )}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="text-2xl leading-none" aria-hidden>
                    {habit.emoji || "•"}
                  </span>
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border-[1.5px]",
                      state.done ? "border-primary-foreground/70" : "border-muted-foreground/45",
                    )}
                    aria-hidden
                  >
                    {state.done && <Check className="size-3.5" />}
                  </span>
                </span>
                <span className="grid gap-0.5">
                  <span className="text-body-strong line-clamp-2 break-words">{habit.name}</span>
                  <StreakBadge value={state.current} className={state.done ? "text-primary-foreground/85" : undefined} />
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
