// Birthdays: a day and a month, the year optional. Pure (unit-tested in
// birthdays.test.ts); client-safe.
//
// Someone born on 29 February has their birthday on 28 February in years
// without one (so osbot and the calendar never skip it).

import { daysBetween } from "./dates"

export type Birthday = { month: number; day: number; year: number | null }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

export const monthNames = LONG_MONTHS

export const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/** Days in a month; February has 29 when no year is given (a birthday may be on the 29th). */
export function daysInMonth(month: number, year: number | null = null) {
  if (month === 2) return year === null || isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** A real birthday: month 1–12, a day that month has (in that year, when given), year 1900–2100. */
export function isValidBirthday(b: Birthday) {
  if (!Number.isInteger(b.month) || b.month < 1 || b.month > 12) return false
  if (b.year !== null && (!Number.isInteger(b.year) || b.year < 1900 || b.year > 2100)) return false
  return Number.isInteger(b.day) && b.day >= 1 && b.day <= daysInMonth(b.month, b.year)
}

const pad = (n: number) => String(n).padStart(2, "0")

/** The birthday's date in `year` (29 Feb → 28 Feb in a common year). */
export function birthdayIn(year: number, b: Pick<Birthday, "month" | "day">) {
  const day = Math.min(b.day, daysInMonth(b.month, year))
  return `${String(year).padStart(4, "0")}-${pad(b.month)}-${pad(day)}`
}

/** The next birthday on or after `today` (YYYY-MM-DD). */
export function nextBirthday(b: Pick<Birthday, "month" | "day">, today: string) {
  const year = Number(today.slice(0, 4))
  const thisYear = birthdayIn(year, b)
  return thisYear >= today ? thisYear : birthdayIn(year + 1, b)
}

/** The age someone turns on `date` (one of their birthdays), or null without a birth year. */
export function ageOn(b: Pick<Birthday, "year">, date: string) {
  if (b.year === null) return null
  const age = Number(date.slice(0, 4)) - b.year
  return age >= 0 ? age : null
}

export type UpcomingBirthday = {
  /** The day of the birthday (YYYY-MM-DD). */
  date: string
  /** 0 = today. */
  daysLeft: number
  /** The age they turn, when the year is known. */
  age: number | null
}

export function upcomingBirthday(b: Birthday, today: string): UpcomingBirthday {
  const date = nextBirthday(b, today)
  return { date, daysLeft: daysBetween(today, date), age: ageOn(b, date) }
}

/** Every birthday of `b` from `from` to `to` (inclusive), earliest first. */
export function birthdaysBetween(b: Birthday, from: string, to: string): string[] {
  const out: string[] = []
  for (let year = Number(from.slice(0, 4)); year <= Number(to.slice(0, 4)); year++) {
    const date = birthdayIn(year, b)
    if (date >= from && date <= to && (b.year === null || year >= b.year)) out.push(date)
  }
  return out
}

/** "24 Dec", or "24 Dec 1990" with the year. */
export function formatBirthday(b: Birthday) {
  return `${b.day} ${MONTHS[b.month - 1]}${b.year !== null ? ` ${b.year}` : ""}`
}

/** "today", "tomorrow", "in 5 days". */
export function birthdayWhen(daysLeft: number) {
  if (daysLeft === 0) return "today"
  if (daysLeft === 1) return "tomorrow"
  return `in ${daysLeft} days`
}

/** "turns 30" or null. */
export function turnsLabel(age: number | null) {
  return age === null ? null : `turns ${age}`
}
