"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { safeAction } from "@/lib/optimistic"
import { formatDate } from "../lib/dates"
import { SNOOZE_DAYS } from "../lib/reminders"
import type { LoanItem } from "../schema"
import { markReturned, reopenLoan, snoozeLoan, updateLoan, writeOff } from "../server-actions"

/**
 * One-tap Returned, Write off and "Remind me in a week", with an Undo toast:
 * the row or page redraws from the server (the actions refresh the route).
 */
export function useLoanActions() {
  const [pending, start] = useTransition()

  function reopen(loan: Pick<LoanItem, "id">) {
    start(async () => {
      const result = await safeAction(() => reopenLoan({ id: loan.id }))
      if (!result.ok) toast.error(result.error)
      else toast.success("Back on the list")
    })
  }

  function returned(loan: Pick<LoanItem, "id" | "title" | "direction">) {
    start(async () => {
      const result = await safeAction(() => markReturned({ id: loan.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`${loan.title}: ${loan.direction === "lent" ? "returned" : "given back"}`, { action: { label: "Undo", onClick: () => reopen(loan) } })
    })
  }

  function writtenOff(loan: Pick<LoanItem, "id" | "title">) {
    start(async () => {
      const result = await safeAction(() => writeOff({ id: loan.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`${loan.title}: written off`, { action: { label: "Undo", onClick: () => reopen(loan) } })
    })
  }

  function snooze(loan: Pick<LoanItem, "id" | "remindOn">) {
    const before = loan.remindOn
    start(async () => {
      const result = await safeAction(() => snoozeLoan({ id: loan.id, days: SNOOZE_DAYS }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`Reminder moved to ${formatDate(result.value.remindOn)}`, {
        action: {
          label: "Undo",
          onClick: () =>
            start(async () => {
              const undone = await safeAction(() => updateLoan({ id: loan.id, remindOn: before }))
              if (!undone.ok) toast.error(undone.error)
            }),
        },
      })
    })
  }

  return { pending, returned, writtenOff, snooze, reopen }
}
