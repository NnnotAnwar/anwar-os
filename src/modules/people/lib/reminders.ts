// osbot's birthday reminders and the weekly "time to catch up" card, as a
// pure schedule (unit-tested in reminders.test.ts).
//
// Birthdays: a card at 10:00 in the owner's clock three days before and one on
// the day itself. Each poll, a person is due when the latest reached stage of
// their next birthday hasn't been sent:
//   - "3" from 10:00 three days before, until the day before the birthday (a
//     bot that was down sends it late, once: "in 2 days");
//   - "0" from 10:00 on the day, until the day ends (a birthday missed while
//     the bot was down is skipped, never "happy birthday" a day late);
//   - a later stage replaces an earlier one that was never sent.
// Delivery keys (osbot_deliveries kind "birthday") include the birthday's
// date, so every year starts fresh.
//
// The weekly nudge: Saturdays from 11:00 (until the brief's 3-hour cut-off),
// once a week, only when someone is overdue (lib/cadence.ts).

import { ageOn, nextBirthday, type Birthday } from "./birthdays"
import { addDaysIso, daysBetween } from "./dates"

export const BIRTHDAY_TIME = "10:00"
/** Days before a birthday osbot writes (0 = the day itself), largest first. */
export const BIRTHDAY_STAGES = [3, 0] as const

/** Saturday (ISO weekday). */
export const NUDGE_WEEKDAY = 6
export const NUDGE_TIME = "11:00"

export type OwnerClock = { today: string; time: string }

export const birthdayKey = (id: string, date: string, stage: number) => `${id}:${date}:${stage}`

/** `<uuid>:<YYYY-MM-DD>:<3|0>`, capturing the person id. */
export const BIRTHDAY_KEY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{4}-\d{2}-\d{2}):(3|0)$/

const reached = (day: string, clock: OwnerClock) => day < clock.today || (day === clock.today && clock.time >= BIRTHDAY_TIME)

export type BirthdayPerson = { id: string; birthday: Birthday | null }

export type DueBirthday = {
  id: string
  /** The birthday (YYYY-MM-DD). */
  date: string
  /** 3 or 0. */
  stage: number
  /** 0 = today. */
  daysLeft: number
  age: number | null
  /** Sent after its 10:00 (the bot was down then). */
  late: boolean
  key: string
}

/** Every key a poll could ask about for this person (to look up what was delivered). */
export function candidateKeys(p: BirthdayPerson, today: string): string[] {
  if (!p.birthday) return []
  const date = nextBirthday(p.birthday, today)
  return BIRTHDAY_STAGES.map((stage) => birthdayKey(p.id, date, stage))
}

/** What to send for one person now, or null. At most one card per person per poll. */
export function dueBirthday(p: BirthdayPerson, clock: OwnerClock, delivered: ReadonlySet<string>): DueBirthday | null {
  if (!p.birthday) return null
  const date = nextBirthday(p.birthday, clock.today)
  const daysLeft = daysBetween(clock.today, date)
  // The latest stage reached; "3" only while the birthday is still ahead.
  const stage = BIRTHDAY_STAGES.filter((s) => reached(addDaysIso(date, -s), clock) && (s === 0 || daysLeft > 0)).at(-1)
  if (stage === undefined) return null
  const key = birthdayKey(p.id, date, stage)
  if (delivered.has(key)) return null
  return { id: p.id, date, stage, daysLeft, age: ageOn(p.birthday, date), late: addDaysIso(date, -stage) < clock.today, key }
}

/** Every person's due card, soonest birthday first. */
export function dueBirthdays<P extends BirthdayPerson>(people: readonly P[], clock: OwnerClock, delivered: ReadonlySet<string>) {
  return people
    .map((person) => {
      const due = dueBirthday(person, clock, delivered)
      return due ? { ...due, person } : null
    })
    .filter((d) => d !== null)
    .sort((a, b) => a.daysLeft - b.daysLeft)
}
