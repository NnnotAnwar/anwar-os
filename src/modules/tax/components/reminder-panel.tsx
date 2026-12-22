"use client"

import { useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { ArrowUpRight, Bell, Plus } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { formatDay } from "../lib/deadlines"
import type { Reminders } from "../schema"
import { addReminder, syncReminder } from "../server-actions"

/**
 * Reminders come from Maintenance (its "Tax return" and "Ask for the annual
 * tax settlement" chores, which osbot announces in Telegram), so there is never
 * a second set. This shows the linked chore, offers to move it to the computed
 * deadline, or to add the one this year's path needs.
 */
export function ReminderPanel({ year, reminders }: { year: number; reminders: Reminders }) {
  const [pending, start] = useTransition()

  if (!reminders.available) return null

  function add(which: "return" | "settlement") {
    start(async () => {
      const result = await safeAction(() => addReminder({ year, which }))
      if (!result.ok) toast.error(result.error)
      else toast.success("Added to Maintenance: osbot reminds you in Telegram before it's due.")
    })
  }

  function sync(which: "return" | "settlement") {
    start(async () => {
      const result = await safeAction(() => syncReminder({ year, which }))
      if (!result.ok) toast.error(result.error)
      else toast.success(`Moved to ${formatDay(result.value.dueOn)} in Maintenance.`)
    })
  }

  return (
    <div className="grid gap-2" aria-busy={pending}>
      <h3 className="text-eyebrow flex items-center gap-1.5 text-muted-foreground">
        <Bell className="size-3.5" />
        Reminder
      </h3>
      {reminders.linked.map((r) => (
        <div key={r.id} className="grid gap-1.5 rounded-lg bg-field px-3 py-2">
          <Link
            href={r.href}
            className="text-body flex min-h-11 items-center gap-2 rounded outline-none hover:text-text-accent focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
          >
            <span className="min-w-0 flex-1">
              {r.title}
              <span className="text-caption block text-muted-foreground">Maintenance · due {formatDay(r.dueOn)}</span>
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </Link>
          {r.sameSeason && r.dueOn !== r.expected && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-caption min-w-0 flex-1 text-muted-foreground">This year&apos;s deadline is {formatDay(r.expected)}.</p>
              <Button type="button" variant="outline" className="h-11 md:h-8" disabled={pending} onClick={() => sync(r.which)}>
                Move to {formatDay(r.expected)}
              </Button>
            </div>
          )}
        </div>
      ))}
      {reminders.missing ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-caption min-w-0 flex-1 text-muted-foreground">
            No Maintenance chore for “{reminders.missing.label.toLowerCase()}” yet. Add one and osbot reminds you in Telegram before {formatDay(reminders.missing.day)}.
          </p>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending} onClick={() => add(reminders.missing!.which)}>
            <Plus />
            Add reminder
          </Button>
        </div>
      ) : (
        reminders.linked.length > 0 && <p className="text-caption text-muted-foreground">osbot reminds you in Telegram before it&apos;s due; tick it done in Maintenance.</p>
      )}
    </div>
  )
}
