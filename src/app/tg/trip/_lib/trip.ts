// The Trip Mini App's choices: which trip it shows, which day of it, which
// tickets belong to that day and when the packing list opens by itself. Pure
// (unit-tested in trip.test.ts); client-safe. The trips module keeps every
// rule about trips (status, countdown, the plan, the documents check).
import { addDaysIso, daysBetween } from "@/modules/trips/lib/dates"
import type { PlanItem } from "@/modules/trips/lib/itinerary"
import type { AttachedFile, TripSummary } from "@/modules/trips/schema"

/** Trips the screen can show: the ongoing ones, then the upcoming ones (the module's order). */
export function tripsAhead<T extends Pick<TripSummary, "status">>(trips: T[]): T[] {
  return trips.filter((t) => t.status === "ongoing" || t.status === "planned")
}

/** The trip asked for (?trip=…) when it's one of them, else the first: the ongoing one, or the next. */
export function pickTrip<T extends Pick<TripSummary, "id">>(trips: T[], wanted: string | null | undefined): T | null {
  return trips.find((t) => t.id === wanted) ?? trips[0] ?? null
}

/**
 * The day the screen is about: today during the trip, else its first day (the
 * evening before, that's tomorrow's plan). A trip set "ongoing" by hand outside
 * its dates shows its nearest day.
 */
export function focusDay(trip: Pick<TripSummary, "startsOn" | "endsOn" | "status">, today: string): string {
  if (trip.status !== "ongoing") return trip.startsOn
  if (today < trip.startsOn) return trip.startsOn
  if (today > trip.endsOn) return trip.endsOn
  return today
}

/** "Today", "Tomorrow", or "First day" for a day further off. */
export function dayHeading(day: string, today: string): string {
  if (day === today) return "Today"
  if (day === addDaysIso(today, 1)) return "Tomorrow"
  return "First day"
}

/** The packing list opens by itself the day before the trip and on its first day; collapsed otherwise. */
export function packingOpen(trip: Pick<TripSummary, "startsOn">, today: string): boolean {
  return daysBetween(today, trip.startsOn) <= 1 && today <= trip.startsOn
}

/** A booking reference worth matching in a file name (short ones like "A1" would match anything). */
const MIN_REF = 4
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

/**
 * The trip's tickets, the ones for `day` first: a file is for the day when its
 * name carries the booking reference of one of the day's plan items, or the day
 * itself (2027-05-01 / 20270501). Files aren't tied to plan items in the
 * module, so the rest still shows, after these.
 */
export function ticketsFor(files: AttachedFile[], plan: { item: Pick<PlanItem, "bookingRef"> }[], day: string) {
  const refs = plan.map((p) => normalize(p.item.bookingRef)).filter((ref) => ref.length >= MIN_REF)
  const dayKey = day.replace(/-/g, "")
  const isToday = (file: AttachedFile) => {
    const name = normalize(file.name)
    return name.includes(dayKey) || refs.some((ref) => name.includes(ref))
  }
  const today = files.filter(isToday)
  const rest = files.filter((f) => !isToday(f))
  return { today, rest }
}

/** A map search for an address (opens the maps app on a phone). */
export function mapsHref(address: string) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`
}
