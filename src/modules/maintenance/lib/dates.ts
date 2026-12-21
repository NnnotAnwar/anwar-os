// ISO day helpers ("2026-12-24"), computed at UTC so a day never shifts with
// the server's zone or DST, and the owner's wall clock for "today" and "now".
// Pure; client-safe.

import { formatIsoDate, formatTime, wallClock } from "@/modules/calendar/lib/zoned"

const DAY = 86_400_000
const ISO = /^(\d{4})-(\d{2})-(\d{2})$/

const at = (iso: string) => new Date(`${iso}T00:00:00Z`)
const pad = (n: number, width = 2) => String(n).padStart(width, "0")
const iso = (year: number, month: number, day: number) => `${pad(year, 4)}-${pad(month)}-${pad(day)}`

/** True for a real calendar day written as YYYY-MM-DD. */
export function isIsoDay(value: string) {
  const m = ISO.exec(value)
  if (!m) return false
  const d = at(value)
  return !Number.isNaN(d.getTime()) && d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3])
}

export function parts(day: string) {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number]
  return { year: y, month: m, day: d }
}

export function isLeapYear(year: number) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

/** Days in `month` (1–12) of `year`. */
export function daysInMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/** The day `day` of a month, or the month's last day when it has fewer (31 → 30, 29 Feb → 28 Feb). */
export function clampedDay(year: number, month: number, day: number) {
  return iso(year, month, Math.min(day, daysInMonth(year, month)))
}

export function addDaysIso(day: string, days: number) {
  return new Date(at(day).getTime() + days * DAY).toISOString().slice(0, 10)
}

/**
 * `months` calendar months later (or earlier), on the same day of the month or
 * the month's last day when it is shorter: 31 Jan + 1 month = 28 (29) Feb.
 */
export function addMonthsIso(day: string, months: number) {
  const { year, month, day: d } = parts(day)
  const index = year * 12 + (month - 1) + months
  return clampedDay(Math.floor(index / 12), (index % 12) + 1, d)
}

export function addYearsIso(day: string, years: number) {
  return addMonthsIso(day, years * 12)
}

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string) {
  return Math.round((at(b).getTime() - at(a).getTime()) / DAY)
}

/** "2026-12" for a day. */
export const monthOf = (day: string) => day.slice(0, 7)

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
const shortFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
const monthFormat = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" })
const monthYearFormat = new Intl.DateTimeFormat("en-GB", { month: "short", year: "numeric", timeZone: "UTC" })

/** "24 Dec 2026". */
export function formatDate(day: string) {
  return dateFormat.format(at(day))
}

/** "24 Dec". */
export function formatShortDate(day: string) {
  return shortFormat.format(at(day))
}

/** "24 Dec" in `today`'s year, "24 Dec 2027" in another. */
export function dayLabel(day: string, today: string) {
  return day.slice(0, 4) === today.slice(0, 4) ? formatShortDate(day) : formatDate(day)
}

/** "Mar" for 2027-03, or "Mar 2027" when `withYear`. */
export function formatMonth(month: string, withYear = false) {
  return (withYear ? monthYearFormat : monthFormat).format(at(`${month}-01`))
}

/** "1 Apr" for a month and day (no year). */
export function formatMonthDay(month: number, day: number) {
  return formatShortDate(iso(2000, month, day))
}

/** The owner's calendar day and clock ("2026-11-25", "10:00") at `now`. */
export function ownerClock(timezone: string, now: Date) {
  const w = wallClock(now, timezone)
  return { today: formatIsoDate({ year: w.year, month: w.month, day: w.day }), time: formatTime(w) }
}
