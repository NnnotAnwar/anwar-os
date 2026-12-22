// The dates a status change fills in. Pure, unit-tested in progress.test.ts.

import type { MediaKind, MediaStatus } from "../schema"

type Dates = { startedOn: string | null; finishedOn: string | null }

/**
 * Starting something dates it today, finishing it too, unless the owner gave a
 * date already. Never puts the finish before the start (a start in the future
 * finishes on that day). Starting again something finished earlier (a
 * re-read, or done → want → start) drops the old finish date, which would now
 * sit before the start. Other fields and statuses are left alone.
 */
export function datesFor(status: MediaStatus, dates: Dates, today: string): Dates {
  let { startedOn, finishedOn } = dates
  if (status === "in_progress" && !startedOn) {
    startedOn = today
    if (finishedOn && finishedOn < startedOn) finishedOn = null
  }
  if (status === "done" && !finishedOn) finishedOn = startedOn && startedOn > today ? startedOn : today
  return { startedOn, finishedOn }
}

/**
 * The notes after a status change that cleared a finish date (starting a
 * finished item again): an item has one start and one finish, so the old
 * finish goes to the end of the notes as a line instead of vanishing.
 * Unchanged when no finish was cleared, or when the line wouldn't fit in `max`.
 */
export function notesKeepingFinish(
  notes: string,
  kind: MediaKind,
  was: Pick<Dates, "finishedOn">,
  next: Pick<Dates, "finishedOn">,
  max: number,
): string {
  if (!was.finishedOn || next.finishedOn) return notes
  const line = `${kind === "book" ? "Read" : "Watched"} before, finished ${was.finishedOn}.`
  const kept = notes.trimEnd()
  const out = kept ? `${kept}\n${line}` : line
  return out.length > max ? notes : out
}
