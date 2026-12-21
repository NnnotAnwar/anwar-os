// How often the owner wants to be in touch with someone, and whether that is
// overdue. Pure (unit-tested in cadence.test.ts); client-safe.
//
// A person with a cadence is due once `contactEveryDays` days have passed
// since the last conversation in their timeline, or, with none logged yet,
// since they were added (so adding someone doesn't make them overdue at once).

import { addDaysIso, daysBetween } from "./dates"

export const MAX_CONTACT_EVERY_DAYS = 730

/** The choices the form offers (any whole number of days 1–730 is valid). */
export const cadencePresets = [
  { days: 7, label: "Every week" },
  { days: 14, label: "Every 2 weeks" },
  { days: 30, label: "Every month" },
  { days: 91, label: "Every 3 months" },
  { days: 182, label: "Every 6 months" },
  { days: 365, label: "Every year" },
] as const

/** "every week", "every 2 weeks", "every month", "every 3 months", "every 45 days". */
export function cadenceLabel(days: number) {
  const preset = cadencePresets.find((p) => p.days === days)
  if (preset) return preset.label.toLowerCase()
  if (days === 1) return "every day"
  if (days % 7 === 0 && days <= 56) return `every ${days / 7} weeks`
  return `every ${days} days`
}

export type ContactStatus = {
  /** The day the next conversation is due, or null without a cadence. */
  dueOn: string | null
  /** Days past due (0 = due today), or null when not due yet / no cadence. */
  overdueDays: number | null
  /** Days since the last conversation, or null when none is logged. */
  daysSince: number | null
}

export function contactStatus(
  p: { lastTalkedOn: string | null; contactEveryDays: number | null; addedOn: string },
  today: string,
): ContactStatus {
  const daysSince = p.lastTalkedOn ? Math.max(0, daysBetween(p.lastTalkedOn, today)) : null
  if (!p.contactEveryDays) return { dueOn: null, overdueDays: null, daysSince }
  const dueOn = addDaysIso(p.lastTalkedOn ?? p.addedOn, p.contactEveryDays)
  const late = daysBetween(dueOn, today)
  return { dueOn, overdueDays: late >= 0 ? late : null, daysSince }
}

export const isOverdue = (status: ContactStatus) => status.overdueDays !== null

/** "Talked today", "Talked 3 days ago", "Not logged yet". */
export function lastTalkedLabel(daysSince: number | null) {
  if (daysSince === null) return "No conversation logged yet"
  if (daysSince === 0) return "Talked today"
  if (daysSince === 1) return "Talked yesterday"
  return `Talked ${daysSince} days ago`
}

/** "Due today", "2 days overdue", "Due in 5 days" for someone with a cadence. */
export function dueLabel(status: ContactStatus, today: string) {
  if (!status.dueOn) return null
  if (status.overdueDays === 0) return "Due today"
  if (status.overdueDays !== null) return `${status.overdueDays} ${status.overdueDays === 1 ? "day" : "days"} overdue`
  const left = daysBetween(today, status.dueOn)
  return left === 1 ? "Due tomorrow" : `Due in ${left} days`
}
