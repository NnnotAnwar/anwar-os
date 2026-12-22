// Days as "YYYY-MM-DD" strings, labelled in English. Pure and client-safe.
import { calendarDate } from "@/lib/time"

const at = (day: string) => new Date(`${day}T00:00:00Z`)
const pad = (n: number) => String(n).padStart(2, "0")

/** The owner's calendar day at `now` ("today" follows their zone, not the server's). */
export function ownerToday(timezone: string, now: Date) {
  const d = calendarDate(now, timezone)
  return `${d.year}-${pad(d.month)}-${pad(d.day)}`
}

/** True for a real calendar day written as YYYY-MM-DD (not 2026-02-31). */
export function isIsoDay(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!m) return false
  const d = at(value)
  return !Number.isNaN(d.getTime()) && d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() + 1 === Number(m[2]) && d.getUTCDate() === Number(m[3])
}

export function daysBetween(a: string, b: string) {
  return Math.round((at(b).getTime() - at(a).getTime()) / 86_400_000)
}

const shortFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
const yearFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
const weekdayFormat = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" })

/** "28 Dec", or "28 Dec 2027" outside `today`'s year. */
export function dayLabel(day: string, today: string) {
  return (day.slice(0, 4) === today.slice(0, 4) ? shortFormat : yearFormat).format(at(day))
}

/** "today", "tomorrow", "Mon 28 Dec". */
export function relativeDay(day: string, today: string) {
  const diff = daysBetween(today, day)
  if (diff === 0) return "today"
  if (diff === 1) return "tomorrow"
  if (diff === -1) return "yesterday"
  return `${weekdayFormat.format(at(day))} ${dayLabel(day, today)}`
}

/** "until 28 Dec" for a pickup deadline (or "until today"). */
export function untilLabel(day: string, today: string) {
  const diff = daysBetween(today, day)
  if (diff < 0) return `was due ${dayLabel(day, today)}`
  return `until ${diff === 0 ? "today" : diff === 1 ? "tomorrow" : dayLabel(day, today)}`
}
