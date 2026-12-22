"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2Icon, Plus, Trash2 } from "@/components/icons"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { BIRTH_NUMBER_MESSAGE, looksLikeBirthNumber } from "../lib/personal-id"
import { createYear, deleteYear, updateYear } from "../server-actions"

/** Starts a tax year (with the usual papers) and opens it. */
export function StartYearButton({ year, variant = "default" }: { year: number; variant?: "default" | "outline" }) {
  const router = useRouter()
  const [pending, start] = useTransition()

  function go() {
    start(async () => {
      const result = await safeAction(() => createYear({ year }))
      if (!result.ok) return void toast.error(result.error)
      router.push(`/app/tax/${year}`, { transitionTypes: NAV_FORWARD })
    })
  }

  return (
    <Button type="button" size="lg" variant={variant} onClick={go} disabled={pending} className="h-11 md:h-9">
      {pending ? <Loader2Icon className="animate-spin" /> : <Plus />}
      Start {year}
    </Button>
  )
}

/** Deletes the year (with Undo) and goes back to the list. Files stay in Files. */
export function DeleteYearButton({ year }: { year: number }) {
  const router = useRouter()
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-11 md:size-9"
      aria-label={`Delete tax year ${year}`}
      onClick={() =>
        removeWithUndo({
          message: `Tax year ${year} deleted. Its files stay in Files.`,
          hide: () => router.push("/app/tax", { transitionTypes: NAV_BACK }),
          restore: () => router.push(`/app/tax/${year}`),
          commit: () => deleteYear({ year }),
        })
      }
    >
      <Trash2 />
    </Button>
  )
}

/** Free notes for the year, saved when the field loses focus. Never a birth number. */
export function YearNotes({ year, notes }: { year: number; notes: string }) {
  const [value, setValue] = useState(notes)
  const [saved, setSaved] = useState(notes)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function save() {
    const next = value.trim()
    if (next === saved) return
    if (looksLikeBirthNumber(next)) return setError(BIRTH_NUMBER_MESSAGE)
    setError(null)
    start(async () => {
      const result = await safeAction(() => updateYear({ year, notes: next }))
      if (!result.ok) setError(result.error)
      else setSaved(next)
    })
  }

  return (
    <div className="grid gap-1.5">
      <label htmlFor="tax-year-notes" className="sr-only">
        Notes for {year}
      </label>
      <Textarea
        id="tax-year-notes"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        maxLength={2000}
        rows={3}
        placeholder="Questions for the advisor, what changed this year…"
        aria-invalid={error ? true : undefined}
        aria-describedby="tax-year-notes-hint"
      />
      <p id="tax-year-notes-hint" className={error ? "text-caption text-destructive" : "text-caption text-muted-foreground"}>
        {error ?? (pending ? "Saving…" : "Saved when you leave the field. Never write birth or ID numbers here.")}
      </p>
    </div>
  )
}
