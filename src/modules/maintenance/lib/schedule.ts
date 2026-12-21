// How an item's due date moves: pure date math on ISO days, unit-tested in
// schedule.test.ts (month ends, leap years). Client-safe.
//
//   interval  every N days / weeks / months / years from the day it was done
//             (done late or early, the next one counts from that day);
//   yearly    a fixed day each year (29 Feb falls on 28 Feb in other years);
//             done early or late, the next one is the first such day after
//             this cycle's due date;
//   once      a one-off: done = finished, nothing comes next.
//
// "Skip this time" moves to the next due date after this cycle's, as if it had
// been done on time, and on until it lies after today.

import type { MaintenanceUnit } from "@/db/schema/maintenance"
import { addDaysIso, addMonthsIso, clampedDay, formatMonthDay, parts } from "./dates"

export type Schedule =
  | { kind: "interval"; every: number; unit: MaintenanceUnit }
  | { kind: "yearly"; month: number; day: number }
  | { kind: "once" }

/** `day` plus one interval. */
export function addInterval(day: string, every: number, unit: MaintenanceUnit) {
  switch (unit) {
    case "day":
      return addDaysIso(day, every)
    case "week":
      return addDaysIso(day, every * 7)
    case "month":
      return addMonthsIso(day, every)
    case "year":
      return addMonthsIso(day, every * 12)
  }
}

/** The yearly day in `year`: 29 Feb is 28 Feb in a common year, 31 Apr can't be saved anyway. */
export function yearlyIn(year: number, month: number, day: number) {
  return clampedDay(year, month, day)
}

/** The first yearly day strictly after `after`. */
export function nextYearlyAfter(after: string, month: number, day: number) {
  const { year } = parts(after)
  const same = yearlyIn(year, month, day)
  return same > after ? same : yearlyIn(year + 1, month, day)
}

/** The first yearly day on or after `from` (a new item's first due date). */
export function nextYearlyFrom(from: string, month: number, day: number) {
  return nextYearlyAfter(addDaysIso(from, -1), month, day)
}

/** The due date after one cycle ending `dueOn`, as if done on time. Null for a one-off. */
export function stepFrom(schedule: Schedule, dueOn: string): string | null {
  switch (schedule.kind) {
    case "interval":
      return addInterval(dueOn, schedule.every, schedule.unit)
    case "yearly":
      return nextYearlyAfter(dueOn, schedule.month, schedule.day)
    case "once":
      return null
  }
}

/**
 * The next due date once a cycle due `dueOn` is done on `doneOn`. Null for a
 * one-off (it is finished).
 */
export function nextAfterDone(schedule: Schedule, dueOn: string, doneOn: string): string | null {
  switch (schedule.kind) {
    case "interval":
      return addInterval(doneOn, schedule.every, schedule.unit)
    case "yearly":
      // Done early (before the deadline) or late: the next deadline after both.
      return nextYearlyAfter(doneOn > dueOn ? doneOn : dueOn, schedule.month, schedule.day)
    case "once":
      return null
  }
}

/** Safety net for the skip loop: no schedule needs more steps than this to pass today. */
const MAX_STEPS = 1000

/**
 * "Skip this time": the next due date after `dueOn` as if it had been done on
 * time, and on, cycle by cycle, until it is after `today`. Null for a one-off.
 */
export function nextAfterSkip(schedule: Schedule, dueOn: string, today: string): string | null {
  let next = stepFrom(schedule, dueOn)
  for (let i = 0; next !== null && next <= today && i < MAX_STEPS; i++) next = stepFrom(schedule, next)
  return next
}

/**
 * Upcoming due dates from `dueOn` through `until`, as if each is done on
 * time (the timeline's projection). At most `limit`.
 */
export function occurrences(schedule: Schedule, dueOn: string, until: string, limit = 60): string[] {
  const days: string[] = []
  let day: string | null = dueOn
  while (day !== null && day <= until && days.length < limit) {
    days.push(day)
    day = stepFrom(schedule, day)
  }
  return days
}

const unitWords: Record<MaintenanceUnit, [string, string]> = {
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
  year: ["year", "years"],
}

export function unitLabel(every: number, unit: MaintenanceUnit) {
  return unitWords[unit][every === 1 ? 0 : 1]
}

/** "Every 3 months", "Every year", "Every year on 1 Apr", "Once". */
export function describeSchedule(schedule: Schedule) {
  switch (schedule.kind) {
    case "interval":
      return schedule.every === 1 ? `Every ${unitLabel(1, schedule.unit)}` : `Every ${schedule.every} ${unitLabel(schedule.every, schedule.unit)}`
    case "yearly":
      return `Every year on ${formatMonthDay(schedule.month, schedule.day)}`
    case "once":
      return "Once"
  }
}

/** "from the last time" for intervals: how the next date is counted, for the detail page. */
export function scheduleHint(schedule: Schedule) {
  switch (schedule.kind) {
    case "interval":
      return "Counted from the day it was last done."
    case "yearly":
      return schedule.month === 2 && schedule.day === 29 ? "On 28 Feb in years without a 29th." : "The same day every year, however early or late it's done."
    case "once":
      return "A one-off: Done finishes it."
  }
}

/** The row's columns as a Schedule. */
export function scheduleOf(row: {
  schedule: Schedule["kind"]
  every: number | null
  unit: MaintenanceUnit | null
  yearlyMonth: number | null
  yearlyDay: number | null
}): Schedule {
  if (row.schedule === "interval") return { kind: "interval", every: row.every ?? 1, unit: row.unit ?? "year" }
  if (row.schedule === "yearly") return { kind: "yearly", month: row.yearlyMonth ?? 1, day: row.yearlyDay ?? 1 }
  return { kind: "once" }
}

/** A Schedule as the row's columns. */
export function scheduleColumns(schedule: Schedule) {
  return {
    schedule: schedule.kind,
    every: schedule.kind === "interval" ? schedule.every : null,
    unit: schedule.kind === "interval" ? schedule.unit : null,
    yearlyMonth: schedule.kind === "yearly" ? schedule.month : null,
    yearlyDay: schedule.kind === "yearly" ? schedule.day : null,
  }
}
