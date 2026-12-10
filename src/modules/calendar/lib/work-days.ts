// Work days: a day the owner has a shift, i.e. an event in the Work category
// that starts that day (in their timezone). The bots use it for what only
// makes sense after a shift: osbot's closing checklist, the expense bot's
// "Tips today?". Pure; the server side reads the calendar in work-days.server.ts.
import type { Occurrence } from "../schema"
import { formatIsoDate, wallClock } from "./zoned"

export type WorkShift = { title: string; location: string; from: string; to: string }

const clock = (iso: string, timeZone: string) => {
  const w = wallClock(new Date(iso), timeZone)
  return `${String(w.hour).padStart(2, "0")}:${String(w.minute).padStart(2, "0")}`
}

/** The day's shift: the earliest Work event starting on `date` (all-day ones count, as "all day"). */
export function shiftOn(occurrences: Occurrence[], date: string, timeZone: string): WorkShift | null {
  const starts = (o: Occurrence) => (o.allDay ? o.start.slice(0, 10) : formatIsoDate(wallClock(new Date(o.start), timeZone)))
  const shift = occurrences
    .filter((o) => o.category === "work" && starts(o) === date)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!shift) return null
  return {
    title: shift.title,
    location: shift.location,
    from: shift.allDay ? "" : clock(shift.start, timeZone),
    to: shift.allDay ? "" : clock(shift.end, timeZone),
  }
}
