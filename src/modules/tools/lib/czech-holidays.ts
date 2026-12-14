/**
 * Czech public holidays and working days, by law 245/2000 Sb. (o státních
 * svátcích, o ostatních svátcích, o významných dnech a o dnech pracovního
 * klidu). Thirteen days off a year; a holiday that falls on a weekend is simply
 * lost, Czechia has no substitute day.
 *
 * Dates are plain "YYYY-MM-DD" strings. Internally a date is a day number (days
 * since 1970-01-01, computed in UTC), so no time zone or daylight-saving shift
 * can move a holiday by a day.
 */

export type IsoDate = string

export type HolidayKey =
  | "new-year"
  | "good-friday"
  | "easter-monday"
  | "labour-day"
  | "liberation-day"
  | "cyril-methodius"
  | "jan-hus"
  | "statehood-day"
  | "independence-day"
  | "freedom-democracy-day"
  | "christmas-eve"
  | "christmas-day"
  | "st-stephen"

export type Holiday = {
  key: HolidayKey
  date: IsoDate
  /** English name. */
  name: string
  /** A shorter English name for tight spots ("New Year"). */
  short: string
  /** The name in the law, in Czech. */
  nameCs: string
}

const DAY_MS = 86_400_000

/** Fixed-date holidays as [month, day, key, English, short English, Czech]. */
const FIXED: readonly [number, number, HolidayKey, string, string, string][] = [
  [1, 1, "new-year", "New Year’s Day, Restoration Day of the Czech State", "New Year", "Nový rok, Den obnovy samostatného českého státu"],
  [5, 1, "labour-day", "Labour Day", "Labour Day", "Svátek práce"],
  [5, 8, "liberation-day", "Liberation Day", "Liberation Day", "Den vítězství"],
  [7, 5, "cyril-methodius", "Saints Cyril and Methodius Day", "Cyril and Methodius", "Den slovanských věrozvěstů Cyrila a Metoděje"],
  [7, 6, "jan-hus", "Jan Hus Day", "Jan Hus Day", "Den upálení mistra Jana Husa"],
  [9, 28, "statehood-day", "St. Wenceslas Day, Czech Statehood Day", "Statehood Day", "Den české státnosti"],
  [10, 28, "independence-day", "Independent Czechoslovak State Day", "Independence Day", "Den vzniku samostatného československého státu"],
  [11, 17, "freedom-democracy-day", "Struggle for Freedom and Democracy Day", "Freedom and Democracy Day", "Den boje za svobodu a demokracii"],
  [12, 24, "christmas-eve", "Christmas Eve", "Christmas Eve", "Štědrý den"],
  [12, 25, "christmas-day", "Christmas Day", "Christmas Day", "1. svátek vánoční"],
  [12, 26, "st-stephen", "St. Stephen’s Day", "St. Stephen’s Day", "2. svátek vánoční"],
]

/** Good Friday became a public holiday in 2016 (amendment 359/2015 Sb.). */
const GOOD_FRIDAY_SINCE = 2016

const pad = (n: number) => String(n).padStart(2, "0")

/** Day number (days since 1970-01-01) of a calendar date; month is 1–12. */
export function dayNumberOf(year: number, month: number, day: number): number {
  return Math.round(Date.UTC(year, month - 1, day) / DAY_MS)
}

/** Reads "YYYY-MM-DD" into a day number. Throws on anything else, including 2026-02-30. */
export function toDayNumber(date: IsoDate): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) throw new RangeError(`Not a YYYY-MM-DD date: ${date}`)
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const n = dayNumberOf(year, month, day)
  if (fromDayNumber(n) !== date) throw new RangeError(`No such date: ${date}`)
  return n
}

export function fromDayNumber(n: number): IsoDate {
  const d = new Date(n * DAY_MS)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

/** The calendar parts of a day number: month 1–12. */
export function partsOf(n: number): { year: number; month: number; day: number } {
  const d = new Date(n * DAY_MS)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** Day of the week of a day number, 0 = Sunday … 6 = Saturday (like Date#getDay). 1970-01-01 was a Thursday. */
export function weekdayOf(n: number): number {
  return (((n + 4) % 7) + 7) % 7
}

/** Day of the week of a date, 0 = Sunday … 6 = Saturday. */
export function weekday(date: IsoDate): number {
  return weekdayOf(toDayNumber(date))
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromDayNumber(toDayNumber(date) + days)
}

export function daysInMonth(year: number, month: number): number {
  return dayNumberOf(year, month + 1, 1) - dayNumberOf(year, month, 1)
}

/**
 * Easter Sunday in the Gregorian calendar, by the anonymous algorithm published
 * in Nature in 1876 (Meeus/Jones/Butcher).
 */
export function easterSunday(year: number): IsoDate {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const day = ((h + l - 7 * m + 114) % 31) + 1
  return `${year}-${pad(month)}-${pad(day)}`
}

const cache = new Map<number, { list: Holiday[]; byDay: Map<number, Holiday> }>()

function yearTable(year: number) {
  let table = cache.get(year)
  if (!table) {
    const list: Holiday[] = FIXED.map(([month, day, key, name, short, nameCs]) => ({
      key,
      date: `${year}-${pad(month)}-${pad(day)}`,
      name,
      short,
      nameCs,
    }))
    const easter = toDayNumber(easterSunday(year))
    if (year >= GOOD_FRIDAY_SINCE) {
      const date = fromDayNumber(easter - 2)
      list.push({ key: "good-friday", date, name: "Good Friday", short: "Good Friday", nameCs: "Velký pátek" })
    }
    const date = fromDayNumber(easter + 1)
    list.push({ key: "easter-monday", date, name: "Easter Monday", short: "Easter Monday", nameCs: "Velikonoční pondělí" })
    list.sort((x, y) => (x.date < y.date ? -1 : 1))
    table = { list, byDay: new Map(list.map((h) => [toDayNumber(h.date), h])) }
    cache.set(year, table)
  }
  return table
}

/** The year's public holidays in date order (13 from 2016, 12 before). */
export function holidaysIn(year: number): Holiday[] {
  return yearTable(year).list.slice()
}

/** The holiday on a day number, if any. */
export function holidayOnDay(n: number): Holiday | undefined {
  return yearTable(partsOf(n).year).byDay.get(n)
}

export function holidayOn(date: IsoDate): Holiday | undefined {
  return holidayOnDay(toDayNumber(date))
}

export function isHoliday(date: IsoDate): boolean {
  return holidayOn(date) !== undefined
}

export function isWeekendDay(n: number): boolean {
  const w = weekdayOf(n)
  return w === 0 || w === 6
}

export function isWeekend(date: IsoDate): boolean {
  return isWeekendDay(toDayNumber(date))
}

/** Monday to Friday and not a public holiday. */
export function isWorkingDayNumber(n: number): boolean {
  return !isWeekendDay(n) && holidayOnDay(n) === undefined
}

export function isWorkingDay(date: IsoDate): boolean {
  return isWorkingDayNumber(toDayNumber(date))
}

/** Working days from `from` to `to`, both included. 0 when `to` is before `from`. */
export function workingDaysBetween(from: IsoDate, to: IsoDate): number {
  const end = toDayNumber(to)
  let count = 0
  for (let n = toDayNumber(from); n <= end; n++) if (isWorkingDayNumber(n)) count++
  return count
}

/** Working days in a month (1–12). */
export function workingDaysInMonth(year: number, month: number): number {
  const first = dayNumberOf(year, month, 1)
  return workingDaysBetween(fromDayNumber(first), fromDayNumber(first + daysInMonth(year, month) - 1))
}

/** Working days in each month, January first. */
export function workingDaysByMonth(year: number): number[] {
  return Array.from({ length: 12 }, (_, i) => workingDaysInMonth(year, i + 1))
}

export function workingDaysInYear(year: number): number {
  return workingDaysBetween(`${year}-01-01`, `${year}-12-31`)
}
