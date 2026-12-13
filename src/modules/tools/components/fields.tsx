"use client"

import { useId, type CSSProperties, type ReactNode } from "react"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { parseNumberInput } from "../lib/format"
import "./tools.css"

/**
 * A labelled text field for numbers. It stays a text input with a decimal
 * keypad so "3,5" works as well as "3.5"; parsing happens in the calculator.
 */
export function NumberField({
  label,
  value,
  onChange,
  unit,
  hint,
  error,
  className,
  range,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  unit?: string
  hint?: ReactNode
  error?: string
  className?: string
  /** Adds a slider under the field, kept in sync both ways: drag for a rough value, type for an exact one. */
  range?: { min: number; max: number; step: number }
}) {
  const id = useId()
  const describedBy = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined
  const typed = parseNumberInput(value)
  const sliderValue = range ? Math.min(range.max, Math.max(range.min, Number.isFinite(typed) ? typed : range.min)) : 0
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn("h-10 tabular md:text-sm", unit && "pr-12")}
        />
        {unit && (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground"
          >
            {unit}
          </span>
        )}
      </div>
      {range && (
        <input
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          value={sliderValue}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label}${unit ? ` (${unit})` : ""}`}
          aria-valuetext={`${sliderValue}${unit ? ` ${unit}` : ""}`}
          style={{ "--fill": `${((sliderValue - range.min) / (range.max - range.min)) * 100}%` } as CSSProperties}
          className="tool-slider h-6 w-full cursor-pointer"
        />
      )}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  )
}

/** Small uppercase mono caption used above result groups. */
export function SectionLabel({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 id={id} className="text-eyebrow text-muted-foreground">
      {children}
    </h2>
  )
}

/** A label/value row in a result list. Values are mono with tabular figures. */
export function ResultRow({ label, value, unit, hint }: { label: ReactNode; value: ReactNode; unit?: string; hint?: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-sm text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="text-right text-sm tabular">
        {value}
        {unit && <span className="ml-1 text-xs text-muted-foreground">{unit}</span>}
      </dd>
    </div>
  )
}

/**
 * The panel that holds a calculator's results. Only the headline figure inside
 * should be a live region, so screen readers aren't flooded on every keystroke.
 */
export function ResultPanel({ children, className, label }: { children: ReactNode; className?: string; label: string }) {
  return (
    <section aria-label={label} className={cn("grid content-start gap-6 glass rounded-xl p-4 sm:p-6", className)}>
      {children}
    </section>
  )
}
