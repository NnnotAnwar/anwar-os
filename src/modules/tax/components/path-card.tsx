"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { questions } from "../lib/labels"
import { verdictFor, type Answers } from "../lib/path"
import { updateYear } from "../server-actions"
import { chip, VerdictBox } from "./bits"

/**
 * The questions that decide the path, answered with one tap each (saved at
 * once), and the verdict they lead to, recomputed as you answer.
 */
export function PathCard({ year, answers: initial, settlementBy }: { year: number; answers: Answers; settlementBy: string }) {
  const [answers, setAnswers] = useState(initial)
  const [, start] = useTransition()
  const verdict = verdictFor(answers, settlementBy)

  function answer<K extends keyof Answers>(key: K, value: Answers[K]) {
    const before = answers
    const next = { ...answers, [key]: answers[key] === value ? null : value }
    if (key === "employers" && next.employers !== "parallel") next.sideJob = null
    setAnswers(next)
    start(async () => {
      const result = await safeAction(() => updateYear({ year, [key]: next[key] }))
      if (!result.ok) {
        setAnswers(before)
        toast.error(result.error)
      }
    })
  }

  return (
    <div className="grid gap-4">
      {questions.map((q) => {
        if (q.key === "sideJob" && answers.employers !== "parallel") return null
        const id = `q-${q.key}`
        return (
          <fieldset key={q.key} className="grid gap-2" aria-describedby={`${id}-hint`}>
            <legend className="text-body-strong mb-1">{q.label}</legend>
            <p id={`${id}-hint`} className="text-caption -mt-1 text-muted-foreground">
              {q.hint}
            </p>
            <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={q.label}>
              {(q.options as readonly (readonly [string, string])[]).map(([value, label]) => {
                const on = answers[q.key] === value
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => answer(q.key, value as Answers[typeof q.key])}
                    className={cn(chip(on), value === "unsure" && !on && "border-dashed")}
                  >
                    {label}
                  </button>
                )
              })}
            </div>
          </fieldset>
        )
      })}
      <VerdictBox verdict={verdict} />
    </div>
  )
}
