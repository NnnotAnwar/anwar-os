// osbot's /event: a quick-add draft (src/modules/calendar/lib/quick-add.ts) as
// the calendar's create input, and the "Tue 22 Dec · 14:00–15:00" line its
// card shows. Pure, unit-tested in event.test.ts.

import type { QuickDraft } from "@/modules/calendar/lib/quick-add"
import { formatIsoDate, formatTime, weekdayOf, type LocalDate } from "@/modules/calendar/lib/zoned"

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Tue 22 Dec · 14:00–15:00", "Sat 19 Dec · all day"; the year only when it isn't `today`'s. */
export function eventWhen(draft: Pick<QuickDraft, "date" | "time">, today: LocalDate): string {
  const { year, month, day } = draft.date
  const date = `${WEEKDAYS[weekdayOf(draft.date) - 1]} ${day} ${MONTHS[month - 1]}${year === today.year ? "" : ` ${year}`}`
  const time = draft.time ? `${formatTime(draft.time.start)}–${formatTime(draft.time.end)}` : "all day"
  return `${date} · ${time}`
}

/** The calendar module's create input for a draft (timed in `timezone`, or all day). */
export function eventInput(draft: QuickDraft, notes: string, timezone: string) {
  const date = formatIsoDate(draft.date)
  return {
    title: draft.title,
    notes,
    allDay: !draft.time,
    startDate: date,
    endDate: date,
    startTime: draft.time ? formatTime(draft.time.start) : undefined,
    endTime: draft.time ? formatTime(draft.time.end) : undefined,
    timezone,
  }
}
