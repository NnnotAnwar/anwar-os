// osbot's maintenance reminders, as a pure schedule (unit-tested in
// reminders.test.ts). Mirrors the documents module's expiry reminders.
//
// An item has up to two "stages" per cycle: "window" on the day it enters its
// remind window (`remind_days` before the due date; none when that is 0) and
// "due" on the due date. A stage is reached at 10:00 in the owner's clock on
// its day. Each poll, an item is due when its *latest* reached stage hasn't
// been delivered yet:
//   - on time: the bot sends it at ~10:00 on the stage's day;
//   - late: if the bot was down that day, it goes out at the next poll, once,
//     unless it is more than LATE_DAYS old;
//   - superseded: a window card never sent is dropped once the due day comes.
// Stages before `remindersFrom` (the day the cycle or the schedule was set)
// are never sent, so a new item or a fresh cycle doesn't fire a stale card.
// A snooze (`snoozedUntil`) replaces the stages up to and including its day
// with one card at 10:00 on that day.
//
// Delivery keys (osbot_deliveries kind "maintenance") include the due date,
// so the next cycle (after Done or Skip) starts a fresh schedule.

import { addDaysIso, daysBetween } from "./dates"

export const REMINDER_TIME = "10:00"
export const LATE_DAYS = 7

export type OwnerClock = { today: string; time: string }

export type ScheduledItem = {
  id: string
  dueOn: string
  remindDays: number
  remindersFrom: string
  snoozedUntil: string | null
  completedOn: string | null
}

export type Stage = {
  /** "window", "due", or "snooze-YYYY-MM-DD". */
  stage: string
  day: string
}

/** Every stage of the item's current cycle, earliest first. A finished one-off has none. */
export function reminderStages(item: ScheduledItem): Stage[] {
  if (item.completedOn) return []
  let stages: Stage[] = []
  if (item.remindDays > 0) stages.push({ stage: "window", day: addDaysIso(item.dueOn, -item.remindDays) })
  stages.push({ stage: "due", day: item.dueOn })
  if (item.snoozedUntil) {
    const until = item.snoozedUntil
    stages = [...stages.filter((s) => s.day > until), { stage: `snooze-${until}`, day: until }].sort((a, b) => a.day.localeCompare(b.day))
  }
  return stages
}

/** Whether a day's 10:00 has come, in the owner's clock. */
export function reached(day: string, clock: OwnerClock) {
  return day < clock.today || (day === clock.today && clock.time >= REMINDER_TIME)
}

export const stageKey = (id: string, dueOn: string, stage: string) => `${id}:${dueOn}:${stage}`

/** `<uuid>:<YYYY-MM-DD>:<window | due | snooze-YYYY-MM-DD>`, capturing the item id. */
export const REMINDER_KEY =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{4}-\d{2}-\d{2}):(window|due|snooze-\d{4}-\d{2}-\d{2})$/

/** Every key a poll could ask about for this item (to look up what was delivered). */
export function candidateKeys(item: ScheduledItem): string[] {
  return reminderStages(item).map((s) => stageKey(item.id, item.dueOn, s.stage))
}

/** The latest stage that has been reached and may still be sent, if any. */
export function currentStage(item: ScheduledItem, clock: OwnerClock): Stage | null {
  const stages = reminderStages(item).filter((s) => (s.day >= item.remindersFrom || s.stage.startsWith("snooze-")) && reached(s.day, clock))
  const latest = stages.at(-1) ?? null
  if (latest && daysBetween(latest.day, clock.today) > LATE_DAYS) return null
  return latest
}

export type DueReminder = {
  id: string
  /** "window", "due" or "snooze". */
  stage: "window" | "due" | "snooze"
  /** The day it was due to go out; earlier than today when it goes out late. */
  sendOn: string
  late: boolean
  /** What reminders/ack takes once the card is sent. */
  key: string
}

/** What to send for one item now, or null. At most one card per item per poll. */
export function dueReminder(item: ScheduledItem, clock: OwnerClock, delivered: ReadonlySet<string>): DueReminder | null {
  const stage = currentStage(item, clock)
  if (!stage) return null
  const key = stageKey(item.id, item.dueOn, stage.stage)
  if (delivered.has(key)) return null
  const kind = stage.stage.startsWith("snooze-") ? "snooze" : (stage.stage as "window" | "due")
  return { id: item.id, stage: kind, sendOn: stage.day, late: stage.day < clock.today, key }
}

/** Every item's due card, soonest due first. */
export function dueReminders<I extends ScheduledItem>(items: readonly I[], clock: OwnerClock, delivered: ReadonlySet<string>) {
  return items
    .map((item) => {
      const due = dueReminder(item, clock, delivered)
      return due ? { ...due, item } : null
    })
    .filter((d) => d !== null)
    .sort((a, b) => a.item.dueOn.localeCompare(b.item.dueOn))
}

/** The next card osbot will send for this item (the detail page), or null. */
export function nextReminder(item: ScheduledItem, clock: OwnerClock): Stage | null {
  return reminderStages(item).find((s) => s.day >= item.remindersFrom && !reached(s.day, clock)) ?? null
}
