"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Flame } from "@/components/icons"
import { RoundCheck, Swap } from "@/components/motion/feedback"
import { cn } from "@/lib/utils"
import { keepBusy } from "@/lib/optimistic"
import { setHabitDone } from "../server-actions"

/**
 * The round check for a habit: fills with the accent and pops when done. 44px
 * to the thumb on phones, the circle itself stays 24px.
 */
export function HabitCheck({
  checked,
  onToggle,
  label,
  disabled,
  className,
}: {
  checked: boolean
  onToggle: () => void
  label: string
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onToggle()
      }}
      className={cn(
        "group/check -m-2 flex size-11 shrink-0 items-center justify-center rounded-full outline-none disabled:opacity-60",
        "focus-visible:[&>span]:ring-3 focus-visible:[&>span]:ring-ring/50",
        className,
      )}
    >
      <RoundCheck
        checked={checked}
        className={cn(
          "size-6 border-[1.5px]",
          !checked && "border-muted-foreground/45 group-hover/check:border-accent-500 group-hover/check:bg-accent-500/10",
        )}
        tickClassName="size-3.5"
      />
    </button>
  )
}

/** "🔥 5": the current streak, muted at zero. */
export function StreakBadge({ value, className }: { value: number; className?: string }) {
  return (
    <span
      className={cn("text-caption inline-flex shrink-0 items-center gap-0.5 tabular-nums", value > 0 ? "text-text-accent" : "text-muted-foreground", className)}
      aria-label={`${value} day streak`}
      title={`${value} day streak`}
    >
      <Flame className="size-3.5" />
      <Swap value={value} />
    </span>
  )
}

type Override = { done: boolean; current: number }

/**
 * Optimistic check-offs: the tick shows at once, the streak follows the
 * server's answer, and a failed write puts it back with the reason. `source`
 * is the server data on screen: when a new one arrives, it replaces the local
 * answers whose write is done (a kept-alive page otherwise went on showing a
 * tick undone elsewhere, or yesterday's tick the next morning).
 */
export function useHabitToggle(source: unknown) {
  const [overrides, setOverrides] = useState<Record<string, Override>>({})
  const [busy, setBusy] = useState<Record<string, number>>({})
  const [, start] = useTransition()

  const [seen, setSeen] = useState(source)
  if (seen !== source) {
    setSeen(source)
    setOverrides((prev) => keepBusy(prev, new Set(Object.keys(busy))))
  }

  function key(id: string, date?: string) {
    return date ? `${id}:${date}` : id
  }

  function stateOf<T extends { id: string; done: boolean; current: number }>(habit: T, date?: string): Override {
    return overrides[key(habit.id, date)] ?? { done: habit.done, current: habit.current }
  }

  function toggle(habit: { id: string; name: string; done: boolean; current: number }, date?: string) {
    const k = key(habit.id, date)
    const before = overrides[k] ?? { done: habit.done, current: habit.current }
    const done = !before.done
    setOverrides((prev) => ({ ...prev, [k]: { done, current: Math.max(0, before.current + (done ? 1 : -1)) } }))
    setBusy((prev) => ({ ...prev, [k]: (prev[k] ?? 0) + 1 }))
    start(async () => {
      try {
        const result = await setHabitDone({ id: habit.id, date, done })
        if (!result.ok) {
          setOverrides((prev) => ({ ...prev, [k]: before }))
          toast.error(result.error)
          return
        }
        setOverrides((prev) => ({ ...prev, [k]: { done: result.value.done, current: result.value.current } }))
      } finally {
        setBusy((prev) => {
          const next = { ...prev }
          if ((next[k] ?? 0) > 1) next[k]! -= 1
          else delete next[k]
          return next
        })
      }
    })
  }

  return { stateOf, toggle }
}
