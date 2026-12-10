import "server-only"
import { actions } from "./actions"
import { shiftOn, type WorkShift } from "./lib/work-days"
import { addDays, parseIsoDate, startOfLocalDay } from "./lib/zoned"

export type { WorkShift }

/** The owner's shift on `date` ("2026-12-11", their day), or null on a day off. Runs as the viewer. */
export async function workShiftOn(date: string, timeZone: string): Promise<WorkShift | null> {
  const day = parseIsoDate(date)
  if (!day) return null
  const occurrences = await actions.range.handler({
    from: startOfLocalDay(day, timeZone),
    to: startOfLocalDay(addDays(day, 1), timeZone),
  })
  return shiftOn(occurrences, date, timeZone)
}
