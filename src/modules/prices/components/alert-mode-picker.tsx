"use client"

import { cn } from "@/lib/utils"
import type { AlertMode } from "../schema"

const modes: [AlertMode, string][] = [
  ["drop", "Any drop"],
  ["target", "Below a price"],
  ["stock", "Back in stock"],
]

/** "Alert me on": any drop / below a price (with the amount) / back in stock. */
export function AlertModePicker({
  mode,
  onMode,
  target,
  onTarget,
  currencyLabel,
  idPrefix,
}: {
  mode: AlertMode
  onMode: (mode: AlertMode) => void
  target: string
  onTarget: (value: string) => void
  /** "Kč" next to the amount, when the product's currency is known. */
  currencyLabel?: string
  idPrefix: string
}) {
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span id={`${idPrefix}-mode-label`} className="text-caption text-muted-foreground">
          Telegram alert on
        </span>
        <div role="radiogroup" aria-labelledby={`${idPrefix}-mode-label`} className="segmented max-w-full overflow-x-auto">
          {modes.map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => onMode(value)}
              className={cn(
                "text-small flex h-8 items-center rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-sm:px-2.5",
                mode === value && "segment-active text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "target" && (
        <label className="flex items-center gap-2">
          <span className="text-caption text-muted-foreground">At or below</span>
          <input
            id={`${idPrefix}-target`}
            inputMode="decimal"
            autoComplete="off"
            value={target}
            onChange={(e) => onTarget(e.target.value)}
            placeholder="7500"
            className="h-11 w-32 min-w-0 rounded-lg border border-field-border bg-field px-3 text-base tabular-nums outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:h-9 md:text-sm"
          />
          {currencyLabel && <span className="text-caption text-muted-foreground">{currencyLabel}</span>}
        </label>
      )}
    </div>
  )
}
