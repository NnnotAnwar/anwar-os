"use client"

import { useId, type ReactNode } from "react"
import { GONE_MESSAGE } from "@/lib/item-gone"
import type { AutosaveStatus } from "@/lib/use-autosave"
import { cn } from "@/lib/utils"

// Small form pieces shared by the cv, projects and ideas editors. Native
// controls styled with semantic tokens only, so a re-theme carries over.

export const fieldClass =
  "h-11 w-full min-w-0 rounded-lg border border-field-border bg-field px-3 py-1.5 text-base font-medium md:text-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-accent-500 focus-visible:ring-3 focus-visible:ring-accent-500/20 aria-invalid:border-destructive md:h-8"

export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string
  hint?: string
  className?: string
  children: (id: string) => ReactNode
}) {
  const id = useId()
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-small text-muted-foreground">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-caption text-muted-foreground">{hint}</p>}
    </div>
  )
}

/** A checkbox drawn as a switch. Keyboard and screen readers get a real checkbox. */
export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  description?: string
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="flex items-start gap-3">
      {/* The switch is iOS-sized on phones; its label reaches a 44px hit area around it (the switch itself stays on top, so a tap on it is a tap on it). */}
      <label htmlFor={id} className="relative mt-0.5 inline-flex shrink-0 after:absolute after:-inset-2 max-md:mt-0">
        <input
          id={id}
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
          // Two labels point here (the hit area has no text); name it by the one with words,
          // since some screen readers (VoiceOver) read only the first.
          aria-labelledby={`${id}-l`}
          aria-describedby={description ? `${id}-d` : undefined}
          className="peer relative z-1 h-5 w-9 cursor-pointer appearance-none rounded-full max-md:h-7 max-md:w-12 bg-muted-foreground/30 transition-colors outline-none checked:bg-primary focus-visible:ring-3 focus-visible:ring-accent-500/40 disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span
          aria-hidden
          className="pointer-events-none absolute top-0.5 left-0.5 z-2 size-4 rounded-full bg-white shadow-sm transition-transform duration-200 ease-(--ease-out) peer-checked:translate-x-4 max-md:size-6 max-md:peer-checked:translate-x-5"
        />
      </label>
      <span className="grid gap-0.5 max-md:pt-0.5">
        <label id={`${id}-l`} htmlFor={id} className="cursor-pointer text-body">
          {label}
        </label>
        {description && (
          <span id={`${id}-d`} className="text-caption text-muted-foreground">
            {description}
          </span>
        )}
      </span>
    </div>
  )
}

export function SaveStatus({
  status,
  idleText = "Saves as you type",
  locale = "en",
  timezone,
  className,
}: {
  status: AutosaveStatus
  idleText?: string
  locale?: string
  timezone?: string
  className?: string
}) {
  const text = (() => {
    switch (status.kind) {
      case "idle":
        return idleText
      case "dirty":
        return "Unsaved changes"
      case "saving":
        return "Saving…"
      case "saved":
        return `Saved ${new Intl.DateTimeFormat(locale, {
          timeZone: timezone,
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(new Date(status.at))}`
      case "error":
        return status.message
      case "gone":
        return GONE_MESSAGE
    }
  })()
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn(
        "text-caption truncate text-muted-foreground tabular-nums",
        (status.kind === "error" || status.kind === "gone") && "text-destructive",
        className,
      )}
    >
      {text}
    </p>
  )
}
