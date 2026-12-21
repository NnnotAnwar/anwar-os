// Where a loan stands today, as a pure function (unit-tested in status.test.ts).
//
// An open loan counts from the day that matters: the agreed return day when
// there is one, else the reminder day ("remind me after 14 days", moved on by
// ⏰). Past it, it's overdue and the lists put it first, in red.

import type { LoanDirection, LoanStatus } from "@/db/schema/loans"
import { daysBetween, dayLabel } from "./dates"

/** Within this many days an open loan is "soon". */
export const SOON_DAYS = 7

export type LoanTone = "overdue" | "today" | "soon" | "later" | "returned" | "written_off"

export type LoanState = {
  tone: LoanTone
  /** The chip: "3 days overdue", "Due today", "In 4 days", "5 Jan", "Returned". */
  label: string
  /** One line: "Back by 5 Jan", "Reminder on 5 Jan", "Returned 2 Jan". */
  detail: string
  /** The day it counts from (open loans only). */
  dueOn: string | null
  /** Days from today to dueOn; negative once overdue (open loans only). */
  daysLeft: number | null
}

export type StatusInput = {
  direction: LoanDirection
  status: LoanStatus
  expectedOn: string | null
  remindOn: string
  closedOn: string | null
}

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`)

export function loanState(loan: StatusInput, today: string): LoanState {
  if (loan.status !== "out") {
    const closed = loan.closedOn ? dayLabel(loan.closedOn, today) : ""
    const word = loan.status === "returned" ? (loan.direction === "lent" ? "Returned" : "Given back") : "Written off"
    return { tone: loan.status, label: word, detail: `${word} ${closed}`.trim(), dueOn: null, daysLeft: null }
  }
  const dueOn = loan.expectedOn ?? loan.remindOn
  const left = daysBetween(today, dueOn)
  const detail = loan.expectedOn ? `Back by ${dayLabel(loan.expectedOn, today)}` : `Reminder on ${dayLabel(loan.remindOn, today)}`
  const base = { detail, dueOn, daysLeft: left }
  if (left < 0) return { ...base, tone: "overdue", label: `${days(-left)} overdue` }
  if (left === 0) return { ...base, tone: "today", label: "Due today" }
  if (left === 1) return { ...base, tone: "soon", label: "Tomorrow" }
  if (left <= SOON_DAYS) return { ...base, tone: "soon", label: `In ${days(left)}` }
  return { ...base, tone: "later", label: dayLabel(dueOn, today) }
}

/** Overdue first (most overdue first), then soonest; closed ones newest first. */
export function byUrgency<T extends { state: LoanState; startedOn: string; closedOn: string | null }>(a: T, b: T) {
  const open = (x: T) => x.state.dueOn !== null
  if (open(a) !== open(b)) return open(a) ? -1 : 1
  if (open(a)) return a.state.dueOn!.localeCompare(b.state.dueOn!) || a.startedOn.localeCompare(b.startedOn)
  return (b.closedOn ?? "").localeCompare(a.closedOn ?? "") || b.startedOn.localeCompare(a.startedOn)
}
