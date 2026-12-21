// An item's state on a given day: the chip on the list, the views (Overdue,
// Due soon, Later), the badge and Today. Pure; client-safe.
//
// A snooze parks the item: until `snoozed_until` it is neither overdue nor
// reminded about, and it sorts by the snooze date. Snoozing past the due date
// makes the snooze date the one that counts.

import { daysBetween, formatDate } from "./dates"

/** "Due soon" = within this many days (the view, Today's widget). */
export const SOON_DAYS = 30

export type StatusTone = "overdue" | "today" | "soon" | "later" | "done"

export type ItemStatus = {
  tone: StatusTone
  /** The date that counts now: the due date, or the snooze date when it is later. */
  effectiveOn: string
  /** Days from today to the due date: 0 = today, negative = overdue. */
  daysLeft: number
  /** Snoozed until this day (today or later), or null. */
  snoozedUntil: string | null
  /** The chip: "Overdue", "Due today", "In 12 days", "Snoozed", "Done". */
  label: string
  /** The line under the title: "Overdue by 3 days · 18 Dec 2026", "Due in 12 days · 2 Jan 2027". */
  detail: string
}

export type StatusInput = { dueOn: string; snoozedUntil: string | null; completedOn: string | null }

/** "in 12 days" / "tomorrow" / "today". */
export function inDays(days: number) {
  if (days <= 0) return "today"
  if (days === 1) return "tomorrow"
  return `in ${days} days`
}

/** "1 day" / "3 days". */
export const daysWord = (n: number) => (n === 1 ? "1 day" : `${n} days`)

export function itemStatus(item: StatusInput, today: string): ItemStatus {
  const snoozedUntil = item.snoozedUntil && item.snoozedUntil >= today ? item.snoozedUntil : null
  const effectiveOn = snoozedUntil && snoozedUntil > item.dueOn ? snoozedUntil : item.dueOn
  const daysLeft = daysBetween(today, item.dueOn)
  const date = formatDate(item.dueOn)
  if (item.completedOn) {
    return { tone: "done", effectiveOn: item.completedOn, daysLeft, snoozedUntil: null, label: "Done", detail: `Done ${formatDate(item.completedOn)}` }
  }
  const effectiveDays = daysBetween(today, effectiveOn)
  const tone: StatusTone = effectiveDays < 0 ? "overdue" : effectiveDays === 0 ? "today" : effectiveDays <= SOON_DAYS ? "soon" : "later"
  if (snoozedUntil) {
    const was = daysLeft < 0 ? `was due ${date}` : `due ${date}`
    return { tone, effectiveOn, daysLeft, snoozedUntil, label: "Snoozed", detail: `Snoozed until ${formatDate(snoozedUntil)} · ${was}` }
  }
  if (daysLeft < 0) return { tone, effectiveOn, daysLeft, snoozedUntil, label: "Overdue", detail: `Overdue by ${daysWord(-daysLeft)} · ${date}` }
  if (daysLeft === 0) return { tone, effectiveOn, daysLeft, snoozedUntil, label: "Due today", detail: `Due today · ${date}` }
  const when = inDays(daysLeft)
  return { tone, effectiveOn, daysLeft, snoozedUntil, label: when === "tomorrow" ? "Tomorrow" : `In ${daysWord(daysLeft)}`, detail: `Due ${when} · ${date}` }
}

export const groups = ["overdue", "soon", "later", "done"] as const
export type Group = (typeof groups)[number]

/** Which view an item is in: Overdue, Due soon (today and the next 30 days), Later, or Done (finished one-offs). */
export function groupOf(status: Pick<ItemStatus, "tone">): Group {
  if (status.tone === "overdue") return "overdue"
  if (status.tone === "today" || status.tone === "soon") return "soon"
  if (status.tone === "done") return "done"
  return "later"
}

export const groupLabels: Record<Group, string> = { overdue: "Overdue", soon: "Due soon", later: "Later", done: "Done" }

/** Needs doing now: overdue or due today (the badge, the brief). */
export function needsAttention(status: Pick<ItemStatus, "tone">) {
  return status.tone === "overdue" || status.tone === "today"
}
