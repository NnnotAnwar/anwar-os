// osbot's "warranty ends soon" reminders, as a pure schedule (unit-tested in
// reminders.test.ts). Mirrors the maintenance module's reminders.
//
// A purchase has two stages: "30" (30 days before its last covered day) and
// "7" (7 days before). A stage is reached at 10:00 in the owner's clock on its
// day. Each poll, a purchase is due when its *latest* reached stage hasn't
// been delivered yet:
//   - on time: the bot sends it at ~10:00 on the stage's day;
//   - late: if the bot was down that day, it goes out at the next poll, once,
//     unless it is more than LATE_DAYS old or the warranty has ended;
//   - superseded: a 30-day card never sent is dropped once the 7-day one comes.
// Stages before `remindersFrom` (the day the purchase or its end date was set)
// are never sent, so a purchase added 10 days before its end doesn't get a
// stale 30-day card. A claimed purchase (a claim open, or closed by a
// replacement or refund) gets none.
//
// Delivery keys (osbot_deliveries kind "warranty") include the end date, so a
// changed end date starts a fresh schedule.

import { addDaysIso, daysBetween } from "./dates"

export const REMINDER_TIME = "10:00"
export const LATE_DAYS = 7
/** Days before the end, earliest first. */
export const STAGES = [30, 7] as const
export type StageDays = (typeof STAGES)[number]

export type OwnerClock = { today: string; time: string }

export type ScheduledItem = {
  id: string
  endsOn: string
  remindersFrom: string
  /** True when a claim is open or closed the purchase: no reminders. */
  claimed: boolean
}

export type Stage = { days: StageDays; day: string }

/** Both stages, earliest first; none for a claimed purchase. */
export function reminderStages(item: ScheduledItem): Stage[] {
  if (item.claimed) return []
  return STAGES.map((days) => ({ days, day: addDaysIso(item.endsOn, -days) }))
}

/** Whether a day's 10:00 has come, in the owner's clock. */
export function reached(day: string, clock: OwnerClock) {
  return day < clock.today || (day === clock.today && clock.time >= REMINDER_TIME)
}

export const stageKey = (id: string, endsOn: string, days: StageDays) => `${id}:${endsOn}:${days}`

/** `<uuid>:<YYYY-MM-DD>:<30 | 7>`, capturing the item id. */
export const REMINDER_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{4}-\d{2}-\d{2}):(30|7)$/

/** Every key a poll could ask about for this item (to look up what was delivered). */
export function candidateKeys(item: ScheduledItem): string[] {
  return reminderStages(item).map((s) => stageKey(item.id, item.endsOn, s.days))
}

/** The latest stage that has been reached and may still be sent, if any. */
export function currentStage(item: ScheduledItem, clock: OwnerClock): Stage | null {
  if (item.endsOn < clock.today) return null
  const stages = reminderStages(item).filter((s) => s.day >= item.remindersFrom && reached(s.day, clock))
  const latest = stages.at(-1) ?? null
  if (latest && daysBetween(latest.day, clock.today) > LATE_DAYS) return null
  return latest
}

export type DueReminder = {
  id: string
  /** 30 or 7 days before the end. */
  stage: StageDays
  /** The day it was due to go out; earlier than today when it goes out late. */
  sendOn: string
  late: boolean
  /** What reminders/ack takes once the card is sent. */
  key: string
}

/** What to send for one purchase now, or null. At most one card per purchase per poll. */
export function dueReminder(item: ScheduledItem, clock: OwnerClock, delivered: ReadonlySet<string>): DueReminder | null {
  const stage = currentStage(item, clock)
  if (!stage) return null
  const key = stageKey(item.id, item.endsOn, stage.days)
  if (delivered.has(key)) return null
  return { id: item.id, stage: stage.days, sendOn: stage.day, late: stage.day < clock.today, key }
}

/** Every purchase's due card, soonest end first. */
export function dueReminders<I extends ScheduledItem>(items: readonly I[], clock: OwnerClock, delivered: ReadonlySet<string>) {
  return items
    .map((item) => {
      const due = dueReminder(item, clock, delivered)
      return due ? { ...due, item } : null
    })
    .filter((d) => d !== null)
    .sort((a, b) => a.item.endsOn.localeCompare(b.item.endsOn))
}

/** The next card osbot will send for this purchase (the detail page), or null. */
export function nextReminder(item: ScheduledItem, clock: OwnerClock): Stage | null {
  return reminderStages(item).find((s) => s.day >= item.remindersFrom && !reached(s.day, clock)) ?? null
}
