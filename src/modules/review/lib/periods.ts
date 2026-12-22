// Which days the monthly report compares. A month that is over goes against
// the whole month before; the month in progress goes against the same days of
// the month before (1–22 against 1–22), so a percent change isn't skewed by
// the days still to come. Pure date arithmetic on ISO strings, no I/O.

import { daysInMonth, formatMonth, monthOf, monthRange, shiftMonth } from "@/modules/budget/lib/dates"

/** Inclusive calendar dates, "2026-12-01" … "2026-12-22". */
export type Period = { from: string; to: string }

const pad = (n: number) => String(n).padStart(2, "0")
const lastDay = (month: string) => daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)))

/**
 * The days of `month` and of the month before that the report compares, given
 * `today` in the owner's timezone. In the current month: days 1..N (N = today's
 * day) against days 1..N of the month before, N clamped to its length
 * (March 1–30 against February 1–28). Any other month: whole months.
 */
export function comparedPeriods(month: string, today: string): { period: Period; previousPeriod: Period; sameDays: boolean } {
  const previous = shiftMonth(month, -1)
  if (monthOf(today) !== month) return { period: monthRange(month), previousPeriod: monthRange(previous), sameDays: false }
  const day = Number(today.slice(8, 10))
  return {
    period: { from: `${month}-01`, to: `${month}-${pad(day)}` },
    previousPeriod: { from: `${previous}-01`, to: `${previous}-${pad(Math.min(day, lastDay(previous)))}` },
    sameDays: true,
  }
}

/** Days: "December 1–22" (one day: "December 1"; short: "Dec 1–22"); else the whole month, "December 2026". */
export function periodLabel(period: Period, days: boolean, style: "long" | "short" = "long"): string {
  const month = monthOf(period.from)
  if (!days) return formatMonth(month, "en", style)
  const first = Number(period.from.slice(8, 10))
  const last = Number(period.to.slice(8, 10))
  const name = formatMonth(month, "en", style).split(" ")[0]!
  return first === last ? `${name} ${first}` : `${name} ${first}–${last}`
}
