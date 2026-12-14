"use client"

import { cn } from "@/lib/utils"
import { dayNumberOf, daysInMonth, fromDayNumber, holidayOnDay, weekdayOf, workingDaysByMonth } from "../lib/czech-holidays"

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const
const WEEKDAYS = [
  ["Mo", "Monday"],
  ["Tu", "Tuesday"],
  ["We", "Wednesday"],
  ["Th", "Thursday"],
  ["Fr", "Friday"],
  ["Sa", "Saturday"],
  ["Su", "Sunday"],
] as const

/** The id of a month's block, so a suggestion can scroll its month into view. */
export const monthAnchor = (prefix: string, month: number) => `${prefix}-month-${month}`

/*
 * Cell looks, each with a cue besides colour: a holiday has a dot under its
 * number, a vacation day is a solid filled chip, the rest of a break has a
 * dashed outline, a weekend sits in the Sa/Su columns on a grey fill.
 */
const CELL = "relative flex aspect-square w-full items-center justify-center rounded-md tabular max-sm:text-sm sm:text-xs"
const WEEKEND = "bg-track text-muted-foreground"
const HOLIDAY =
  "bg-accent-500/15 font-semibold text-text-accent after:absolute after:bottom-[14%] after:size-1 after:rounded-full after:bg-current"
const LEAVE = "bg-primary font-semibold text-primary-foreground"
const BREAK = "border border-dashed border-text-accent"

export function VacationCalendar({
  year,
  leave,
  off,
  today,
  dimUntil,
  anchorPrefix,
}: {
  year: number
  /** Vacation days to fill. */
  leave: ReadonlySet<string>
  /** Every day of the highlighted breaks (vacation days included). */
  off: ReadonlySet<string>
  today: string
  /** Days up to and including this one are greyed out (already past). */
  dimUntil?: string
  anchorPrefix: string
}) {
  const working = workingDaysByMonth(year)
  return (
    <div className="grid gap-x-6 gap-y-6 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
      {MONTHS.map((name, i) => {
        const month = i + 1
        const first = dayNumberOf(year, month, 1)
        const lead = (weekdayOf(first) + 6) % 7
        const length = daysInMonth(year, month)
        const cells: (number | null)[] = [
          ...Array.from({ length: lead }, () => null),
          ...Array.from({ length }, (_, d) => first + d),
        ]
        while (cells.length % 7) cells.push(null)
        const weeks = Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7))

        return (
          <table
            key={name}
            id={monthAnchor(anchorPrefix, month)}
            className="w-full table-fixed scroll-mt-24 border-separate border-spacing-0.5"
          >
            <caption className="mb-1.5 text-left">
              <span className="text-heading">{name}</span>{" "}
              <span className="text-caption text-muted-foreground tabular">· {working[i]} working days</span>
            </caption>
            <thead>
              <tr>
                {WEEKDAYS.map(([short, long]) => (
                  <th key={short} scope="col" className="pb-0.5 text-caption font-medium text-muted-foreground">
                    <abbr title={long} className="no-underline">
                      {short}
                    </abbr>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((week, w) => (
                <tr key={w}>
                  {week.map((n, d) => {
                    if (n === null) return <td key={d} />
                    const date = fromDayNumber(n)
                    const holiday = holidayOnDay(n)
                    const weekend = d >= 5
                    const isLeave = leave.has(date)
                    const inBreak = off.has(date)
                    const notes = [
                      holiday && `holiday, ${holiday.name}`,
                      isLeave && "vacation day",
                      inBreak && !isLeave && "day off in the break",
                      date === today && "today",
                    ].filter(Boolean)
                    return (
                      <td key={d} className="p-0">
                        <div
                          className={cn(
                            CELL,
                            isLeave ? LEAVE : holiday ? HOLIDAY : weekend && WEEKEND,
                            inBreak && !isLeave && BREAK,
                            date === today && "ring-2 ring-foreground/50",
                            dimUntil && date <= dimUntil && "opacity-40",
                          )}
                        >
                          {n - first + 1}
                          {notes.length > 0 && <span className="sr-only">, {notes.join(", ")}</span>}
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )
      })}
    </div>
  )
}

/** The key to the calendar: each swatch repeats the cell's non-colour cue and is labelled. */
export function CalendarLegend({ showBreak }: { showBreak: boolean }) {
  const items: [string, string][] = [
    [HOLIDAY, "Public holiday"],
    [WEEKEND, "Weekend"],
    [LEAVE, "Vacation day to take"],
  ]
  if (showBreak) items.push([BREAK, "Rest of the break"])
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Calendar key">
      {items.map(([look, label]) => (
        <li key={label} className="flex items-center gap-2 text-small text-muted-foreground">
          <span aria-hidden className={cn(CELL, look, "size-6 w-6 text-[10px] max-sm:text-[10px]")}>
            {look === LEAVE || look === HOLIDAY ? "1" : look === WEEKEND ? "S" : ""}
          </span>
          {label}
        </li>
      ))}
    </ul>
  )
}
