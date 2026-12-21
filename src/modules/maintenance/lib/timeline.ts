// The next 12 months at a glance: what comes due in each month, projecting
// recurring items forward as if each were done on time. Pure; client-safe.

import type { MaintenanceCategory } from "@/db/schema/maintenance"
import { addMonthsIso, addDaysIso, monthOf } from "./dates"
import { nextAfterDone, occurrences, stepFrom, type Schedule } from "./schedule"

export const TIMELINE_MONTHS = 12

export type TimelineInput = {
  id: string
  title: string
  category: MaintenanceCategory
  schedule: Schedule
  /** The date that counts now (due, or snoozed until). */
  effectiveOn: string
  dueOn: string
  completedOn: string | null
}

export type TimelineEntry = { id: string; title: string; category: MaintenanceCategory; day: string; overdue: boolean; projected: boolean }
export type TimelineMonth = { month: string; entries: TimelineEntry[] }

/** This month and the 11 after it. Overdue items sit in this month, marked. */
export function timeline(items: readonly TimelineInput[], today: string, months = TIMELINE_MONTHS): TimelineMonth[] {
  const first = `${monthOf(today)}-01`
  const end = addDaysIso(addMonthsIso(first, months), -1)
  const buckets: TimelineMonth[] = Array.from({ length: months }, (_, i) => ({ month: monthOf(addMonthsIso(first, i)), entries: [] }))
  const at = new Map(buckets.map((b) => [b.month, b]))
  for (const item of items) {
    if (item.completedOn) continue
    const current = item.effectiveOn
    const add = (day: string, projected: boolean) => {
      const overdue = day < today
      const bucket = at.get(overdue ? monthOf(today) : monthOf(day))
      bucket?.entries.push({ id: item.id, title: item.title, category: item.category, day, overdue, projected })
    }
    if (current <= end) add(current, false)
    // Later cycles as if each is done on time (an overdue one as if done today);
    // a snooze doesn't move the schedule.
    const next = item.dueOn < today ? nextAfterDone(item.schedule, item.dueOn, today) : stepFrom(item.schedule, item.dueOn)
    if (next) for (const day of occurrences(item.schedule, next, end)) if (day > current) add(day, true)
  }
  for (const bucket of buckets) bucket.entries.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title))
  return buckets
}
