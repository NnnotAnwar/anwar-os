"use client"

import { useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"

/** True from the moment `value` changes on screen; never for the value it arrived with. */
function useChanged(value: unknown) {
  const [seen, setSeen] = useState(value)
  const [changed, setChanged] = useState(false)
  if (seen !== value) {
    setSeen(value)
    setChanged(true)
  }
  return [changed, () => setChanged(false)] as const
}

/**
 * The round tick of tasks, habits and selections. Ticking it pops the circle,
 * draws the tick and lets a ring go; a box that was already ticked when the
 * page opened just sits there. Sizes and the unticked look come from the caller.
 */
export function RoundCheck({ checked, className, tickClassName }: { checked: boolean; className?: string; tickClassName?: string }) {
  const [changed, settle] = useChanged(checked)
  return (
    <span
      aria-hidden
      onAnimationEnd={(e) => e.animationName === "ring-out" && settle()}
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-full transition-colors",
        checked && "border-primary bg-primary text-primary-foreground",
        checked && changed && "just-checked",
        className,
      )}
    >
      <svg viewBox="0 0 16 16" className={cn("size-3", !checked && "opacity-0 group-hover/check:opacity-40", tickClassName)}>
        <path
          d="M3.5 8.5l3 3 6-7"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  )
}

/** Text that rolls in when it changes (a count, a streak, a total). `value` is what counts as a change. */
export function Swap({ value, children, className }: { value: string | number; children?: ReactNode; className?: string }) {
  const [changed] = useChanged(value)
  return (
    <span key={value} className={cn(changed && "swap-in", className)}>
      {children ?? value}
    </span>
  )
}
