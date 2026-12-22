"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import type { TaxFilingMethod } from "@/db/schema/tax"
import { safeAction } from "@/lib/optimistic"
import { filingLabels } from "../lib/labels"
import { updateYear } from "../server-actions"
import { chip } from "./bits"

const methods: TaxFilingMethod[] = ["employer", "electronic", "paper", "advisor", "undecided"]

/** How the year will be settled: picks the deadline that counts (and the Maintenance reminder's date). */
export function FilingPicker({ year, filing }: { year: number; filing: TaxFilingMethod }) {
  const [value, setValue] = useState(filing)
  const [pending, start] = useTransition()

  function pick(next: TaxFilingMethod) {
    if (next === value) return
    const before = value
    setValue(next)
    start(async () => {
      const result = await safeAction(() => updateYear({ year, filing: next }))
      if (!result.ok) {
        setValue(before)
        toast.error(result.error)
      }
    })
  }

  return (
    <fieldset className="grid gap-2" aria-busy={pending}>
      <legend className="text-body-strong mb-1">How will you settle it?</legend>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="How will you settle it?">
        {methods.map((m) => (
          <button key={m} type="button" role="radio" aria-checked={value === m} onClick={() => pick(m)} className={chip(value === m)}>
            {filingLabels[m]}
          </button>
        ))}
      </div>
    </fieldset>
  )
}
