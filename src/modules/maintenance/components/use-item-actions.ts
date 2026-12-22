"use client"

import { useTransition } from "react"
import { toast } from "sonner"
import { safeAction } from "@/lib/optimistic"
import { formatDate } from "../lib/dates"
import type { ActionResult, MaintenanceItem, SnoozePeriod } from "../schema"
import { markItemDone, skipItem, snoozeItem, undoEntry, unsnoozeItem } from "../server-actions"

/** "Next: 21 Dec 2027" after a Done or Skip, or "All done" for a finished one-off. */
export function nextLine(result: ActionResult) {
  return result.item.completedOn ? "All done" : `next ${formatDate(result.item.dueOn)}`
}

/**
 * One-tap Done, Skip and Snooze with an Undo toast (Planuj Glass): the item's
 * row or page redraws from the server (the actions refresh the route).
 */
export function useItemActions() {
  const [pending, start] = useTransition()

  function undo(logId: string | null) {
    if (!logId) return
    start(async () => {
      const result = await safeAction(() => undoEntry({ logId }))
      if (!result.ok) toast.error(result.error)
      else toast.success("Undone")
    })
  }

  function done(item: Pick<MaintenanceItem, "id" | "title">) {
    start(async () => {
      const result = await safeAction(() => markItemDone({ id: item.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`${item.title}: done · ${nextLine(result.value)}`, {
        action: { label: "Undo", onClick: () => undo(result.value.logId) },
      })
    })
  }

  function skip(item: Pick<MaintenanceItem, "id" | "title">) {
    start(async () => {
      const result = await safeAction(() => skipItem({ id: item.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`Skipped this time · ${nextLine(result.value)}`, {
        action: { label: "Undo", onClick: () => undo(result.value.logId) },
      })
    })
  }

  function snooze(item: Pick<MaintenanceItem, "id" | "title">, period: SnoozePeriod) {
    start(async () => {
      const result = await safeAction(() => snoozeItem({ id: item.id, period }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`Snoozed until ${formatDate(result.value.item.snoozedUntil ?? result.value.item.dueOn)}`, {
        action: {
          label: "Undo",
          onClick: () =>
            start(async () => {
              const undone = await safeAction(() => unsnoozeItem({ id: item.id, restore: result.value.previousSnooze }))
              if (!undone.ok) toast.error(undone.error)
            }),
        },
      })
    })
  }

  function unsnooze(item: Pick<MaintenanceItem, "id">) {
    start(async () => {
      const result = await safeAction(() => unsnoozeItem({ id: item.id }))
      if (!result.ok) toast.error(result.error)
      else toast.success("Snooze cleared")
    })
  }

  return { pending, done, skip, snooze, unsnooze, undo }
}
