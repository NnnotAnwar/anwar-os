// The dates a status change fills in. Pure, unit-tested in dates.test.ts.

import type { MediaStatus } from "../schema"

type Dates = { startedOn: string | null; finishedOn: string | null }

/**
 * Starting something dates it today, finishing it too, unless the owner gave a
 * date already. Never puts the finish before the start (a start in the future
 * finishes on that day). Other fields and statuses are left alone.
 */
export function datesFor(status: MediaStatus, dates: Dates, today: string): Dates {
  let { startedOn, finishedOn } = dates
  if (status === "in_progress" && !startedOn) startedOn = today
  if (status === "done" && !finishedOn) finishedOn = startedOn && startedOn > today ? startedOn : today
  return { startedOn, finishedOn }
}
