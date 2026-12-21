// osbot's Lent & borrowed reminders, as a pure schedule (unit-tested in
// reminders.test.ts). Like maintenance's, simpler: one card per reminder day.
//
// An open loan has one reminder day (`remindOn`): the agreed return day, or N
// days after it changed hands (default 14). The card goes out at 10:00 in the
// owner's clock on that day; if the bot was down, at the next poll, once,
// unless it's more than LATE_DAYS old. ⏰ 1 week moves `remindOn` on, which
// makes a new key, so one more card comes that day. A reminder day before
// `remindersFrom` (the day it was set) is never sent: logging an old loan
// doesn't fire a stale card.
//
// Delivery keys (osbot_deliveries kind "loan"): `<loan id>:<remind on>`.

import type { LoanStatus } from "@/db/schema/loans"
import { addDaysIso, daysBetween } from "./dates"

export const REMINDER_TIME = "10:00"
export const LATE_DAYS = 7
/** "Remind me after N days" when no return day is agreed. */
export const DEFAULT_REMIND_AFTER_DAYS = 14
export const MAX_REMIND_AFTER_DAYS = 365
/** ⏰ from a card or the app. */
export const SNOOZE_DAYS = 7

export type OwnerClock = { today: string; time: string }

export type ScheduledLoan = { id: string; status: LoanStatus; remindOn: string; remindersFrom: string }

export const reminderKey = (id: string, remindOn: string) => `${id}:${remindOn}`

/** `<uuid>:<YYYY-MM-DD>`, capturing the loan id. */
export const REMINDER_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{4}-\d{2}-\d{2})$/

/** The reminder day of a new loan: the agreed return day, or N days after it changed hands. */
export function firstRemindOn(startedOn: string, expectedOn: string | null, remindAfterDays: number = DEFAULT_REMIND_AFTER_DAYS) {
  return expectedOn ?? addDaysIso(startedOn, remindAfterDays)
}

/** Whether a day's 10:00 has come, in the owner's clock. */
export function reached(day: string, clock: OwnerClock) {
  return day < clock.today || (day === clock.today && clock.time >= REMINDER_TIME)
}

export type DueReminder = { id: string; key: string; late: boolean }

/** The card to send for one loan now, or null. */
export function dueReminder(loan: ScheduledLoan, clock: OwnerClock, delivered: ReadonlySet<string>): DueReminder | null {
  if (loan.status !== "out" || loan.remindOn < loan.remindersFrom || !reached(loan.remindOn, clock)) return null
  if (daysBetween(loan.remindOn, clock.today) > LATE_DAYS) return null
  const key = reminderKey(loan.id, loan.remindOn)
  if (delivered.has(key)) return null
  return { id: loan.id, key, late: loan.remindOn < clock.today }
}

/** Every loan's due card, oldest reminder day first. */
export function dueReminders<L extends ScheduledLoan>(loans: readonly L[], clock: OwnerClock, delivered: ReadonlySet<string>) {
  return loans
    .map((loan) => {
      const due = dueReminder(loan, clock, delivered)
      return due ? { ...due, loan } : null
    })
    .filter((d) => d !== null)
    .sort((a, b) => a.loan.remindOn.localeCompare(b.loan.remindOn))
}

/** The next card osbot will send for this loan (the detail page), or null. */
export function nextReminder(loan: ScheduledLoan, clock: OwnerClock): string | null {
  if (loan.status !== "out" || loan.remindOn < loan.remindersFrom || reached(loan.remindOn, clock)) return null
  return loan.remindOn
}
