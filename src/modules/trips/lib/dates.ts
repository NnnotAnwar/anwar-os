// Day arithmetic for trips. ISO days ("2027-05-01") at UTC, so a day never
// shifts; the shared helpers come from the documents module. Pure; client-safe.
import { addDaysIso, daysBetween, formatDate, formatShortDate, isIsoDay, ownerClock } from "@/modules/documents/lib/dates"

export { addDaysIso, daysBetween, formatDate, formatShortDate, isIsoDay, ownerClock }

const at = (iso: string) => new Date(`${iso}T00:00:00Z`)

/**
 * `iso` plus `months` calendar months; the day is clamped to the month's last
 * (31 Aug + 6 months = 28/29 Feb), the way validity rules are read.
 */
export function addMonthsIso(iso: string, months: number) {
  const d = at(iso)
  const year = d.getUTCFullYear()
  const month = d.getUTCMonth() + months
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), last))).toISOString().slice(0, 10)
}

/** Every day from `from` to `to`, both included. */
export function daysOf(from: string, to: string): string[] {
  const out: string[] = []
  for (let day = from; day <= to; day = addDaysIso(day, 1)) out.push(day)
  return out
}

const weekdayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
})
const longWeekday = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})

/** "Sat 1 May". */
export function formatDay(iso: string) {
  return weekdayFormat.format(at(iso))
}

/** "Saturday 1 May". */
export function formatLongDay(iso: string) {
  return longWeekday.format(at(iso))
}

/** "1–8 May 2027", "28 Apr – 3 May 2027", "28 Dec 2026 – 3 Jan 2027". */
export function formatRange(from: string, to: string) {
  if (from === to) return formatDate(from)
  const [fy, fm] = [from.slice(0, 4), from.slice(5, 7)]
  const [ty, tm] = [to.slice(0, 4), to.slice(5, 7)]
  if (fy !== ty) return `${formatDate(from)} – ${formatDate(to)}`
  if (fm !== tm) return `${formatShortDate(from)} – ${formatDate(to)}`
  return `${Number(from.slice(8, 10))}–${formatDate(to)}`
}

/** "8 days" / "1 day": how long a trip is, both ends included. */
export function lengthLabel(from: string, to: string) {
  const n = daysBetween(from, to) + 1
  return `${n} ${n === 1 ? "day" : "days"}`
}
