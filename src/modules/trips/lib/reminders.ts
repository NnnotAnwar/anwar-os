// When osbot sends the "you leave tomorrow" card: at REMINDER_TIME on the
// evening before a trip's first day, in the owner's clock. A card the bot
// missed (it was down) still goes out until LATE_UNTIL on the day itself;
// later than that it's dropped. Done trips get nothing. The delivery key is
// the trip and its first day, so moving the trip earns it a new card.
// Pure; client-safe.
import type { TripStatus } from "@/db/schema/trips"
import { addDaysIso } from "./dates"

export const REMINDER_TIME = "18:00"
export const LATE_UNTIL = "12:00"
export const REMINDER_KEY = /^([0-9a-f-]{36}):(\d{4}-\d{2}-\d{2})$/

export const reminderKey = (trip: { id: string; startsOn: string }) => `${trip.id}:${trip.startsOn}`

export type DueReminder = { key: string; late: boolean }

/** The card due now for `trip`, or null (not its time, a done trip, or already sent). */
export function departureReminder(
  trip: { id: string; startsOn: string; status: TripStatus },
  clock: { today: string; time: string },
  sent: ReadonlySet<string>,
): DueReminder | null {
  if (trip.status === "done") return null
  const key = reminderKey(trip)
  if (sent.has(key)) return null
  const eve = addDaysIso(trip.startsOn, -1)
  if (clock.today === eve && clock.time >= REMINDER_TIME) return { key, late: false }
  if (clock.today === trip.startsOn && clock.time < LATE_UNTIL) return { key, late: true }
  return null
}
