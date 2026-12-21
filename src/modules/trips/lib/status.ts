// Where a trip stands: planned, ongoing or done. Unless the owner set one by
// hand, the dates decide: before the first day it's planned, from the first
// to the last day ongoing, after it done. Pure; client-safe.
import type { TripStatus } from "@/db/schema/trips"
import { daysBetween } from "./dates"

export const statusLabels: Record<TripStatus, string> = {
  planned: "Planned",
  ongoing: "Ongoing",
  done: "Done",
}

/** What the dates alone say on `today`. */
export function statusFromDates(startsOn: string, endsOn: string, today: string): TripStatus {
  if (today < startsOn) return "planned"
  if (today <= endsOn) return "ongoing"
  return "done"
}

/** The status shown and acted on: the owner's choice, or the dates'. */
export function effectiveStatus(trip: { status: TripStatus | null; startsOn: string; endsOn: string }, today: string): TripStatus {
  return trip.status ?? statusFromDates(trip.startsOn, trip.endsOn, today)
}

/** "in 12 days", "tomorrow", "Day 3 of 8", "ended 2 days ago", "ended yesterday". */
export function countdown(startsOn: string, endsOn: string, today: string): string {
  if (today < startsOn) {
    const days = daysBetween(today, startsOn)
    return days === 1 ? "tomorrow" : `in ${days} days`
  }
  if (today <= endsOn) return `Day ${daysBetween(startsOn, today) + 1} of ${daysBetween(startsOn, endsOn) + 1}`
  const ago = daysBetween(endsOn, today)
  return ago === 1 ? "ended yesterday" : `ended ${ago} days ago`
}

/**
 * Trips in the order the list shows them: ongoing first, then upcoming
 * (soonest first), then done (most recent first).
 */
export function sortTrips<
  T extends {
    status: TripStatus
    startsOn: string
    endsOn: string
    name: string
  },
>(trips: T[]): T[] {
  const rank: Record<TripStatus, number> = { ongoing: 0, planned: 1, done: 2 }
  return [...trips].sort((a, b) => {
    if (a.status !== b.status) return rank[a.status] - rank[b.status]
    if (a.status === "done") return b.endsOn.localeCompare(a.endsOn) || a.name.localeCompare(b.name)
    return a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name)
  })
}
