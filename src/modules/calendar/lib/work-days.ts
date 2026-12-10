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

/**
 * The day's shift: the earliest timed Work event starting on `date`. All-day
 * Work events don't count: a subscribed rota marks vacation and sick leave
 * as all-day entries, and a shift always has hours.
 */
export function shiftOn(occurrences: Occurrence[], date: string, timeZone: string): WorkShift | null {
  const shift = occurrences
    .filter((o) => o.category === "work" && !o.allDay && formatIsoDate(wallClock(new Date(o.start), timeZone)) === date)
    .sort((a, b) => a.start.localeCompare(b.start))[0]
  if (!shift) return null
  return { title: shift.title, location: shift.location, from: clock(shift.start, timeZone), to: clock(shift.end, timeZone) }
}
