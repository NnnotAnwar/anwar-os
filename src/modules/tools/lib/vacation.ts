/**
 * Finds the leave days that buy the longest breaks around Czech public holidays.
 *
 * A break is a run of consecutive days off: weekends, holidays and the leave
 * days taken. A suggestion takes a block of consecutive working days in the
 * chosen year and spends them where they join free days into one break that
 * contains at least one holiday on a weekday (otherwise it is an ordinary week
 * off, the same in any month).
 *
 * Kinds of block considered:
 * - a bridge: free days right before and right after the block (Mon 16 Nov
 *   before a Tuesday holiday, or the whole week between Christmas and New Year);
 * - a single day that stretches a holiday weekend (Thursday before Good Friday);
 *   the break must include a weekend.
 * Blocks that touch free days on one side only and run on for several days are
 * left out: each extra day adds just one day off, no better than any other week.
 *
 * Leave is taken in the chosen year, but a break may reach into the next or
 * previous one (Christmas into New Year).
 */

import {
  dayNumberOf,
  fromDayNumber,
  holidayOnDay,
  isWorkingDayNumber,
  partsOf,
  toDayNumber,
  weekdayOf,
  type Holiday,
  type IsoDate,
} from "./czech-holidays"

export type Bridge = {
  /** The working days taken as leave, in order. */
  leave: IsoDate[]
  /** First and last leave day (holidays inside the block are not leave). */
  from: IsoDate
  to: IsoDate
  /** First and last day of the whole break. */
  start: IsoDate
  end: IsoDate
  leaveDays: number
  daysOff: number
  /** Days off per leave day. */
  efficiency: number
  /** The holidays on a weekday inside the break: the ones that do the work. */
  holidays: Holiday[]
}

export type VacationPlan = {
  /** The chosen breaks in date order. */
  bridges: Bridge[]
  leaveUsed: number
  daysOff: number
  /** Leave days the plan couldn't place on a holiday bridge. */
  leftover: number
}

export type BridgeOptions = {
  /** The most leave days one suggestion may use. */
  maxLeave: number
  /** Only breaks that start after this date (e.g. today). */
  after?: IsoDate
}

/** The most leave days the planner works with; beyond it the search just gets slow. */
export const MAX_LEAVE = 60

const EPSILON = 1e-9

/**
 * The year worth planning by default: from October on, this year's leave is
 * mostly spoken for and people plan the next one.
 */
export function defaultPlannerYear(today: IsoDate): number {
  const { year, month } = partsOf(toDayNumber(today))
  return month >= 10 ? year + 1 : year
}

/** Every bridge in the year using 1…maxLeave days, in no particular order. */
export function bridgeCandidates(year: number, { maxLeave, after }: BridgeOptions): Bridge[] {
  const limit = Math.min(Math.floor(maxLeave), MAX_LEAVE)
  if (!(limit >= 1)) return []
  const first = dayNumberOf(year, 1, 1)
  const last = dayNumberOf(year, 12, 31)
  const afterDay = after ? toDayNumber(after) : -Infinity

  const free = (n: number) => !isWorkingDayNumber(n)
  const working: number[] = []
  for (let n = first; n <= last; n++) if (!free(n)) working.push(n)

  const out: Bridge[] = []
  for (let i = 0; i < working.length; i++) {
    const startLeave = working[i]!
    const freeBefore = free(startLeave - 1)
    for (let k = 1; k <= limit && i + k - 1 < working.length; k++) {
      const endLeave = working[i + k - 1]!
      const freeAfter = free(endLeave + 1)
      const shape = freeBefore && freeAfter ? "bridge" : k === 1 && (freeBefore || freeAfter) ? "stretch" : null
      if (!shape) continue

      let start = startLeave
      while (free(start - 1)) start--
      if (start <= afterDay) continue
      let end = endLeave
      while (free(end + 1)) end++

      const holidays: Holiday[] = []
      let weekend = false
      for (let n = start; n <= end; n++) {
        const h = holidayOnDay(n)
        const w = weekdayOf(n)
        if (w === 0 || w === 6) weekend = true
        else if (h) holidays.push(h)
      }
      if (holidays.length === 0) continue
      // A day next to a lone midweek holiday (Tue 27 Oct before Wed 28 Oct) is two days off, not a break.
      if (shape === "stretch" && !weekend) continue

      const daysOff = end - start + 1
      out.push({
        leave: working.slice(i, i + k).map(fromDayNumber),
        from: fromDayNumber(startLeave),
        to: fromDayNumber(endLeave),
        start: fromDayNumber(start),
        end: fromDayNumber(end),
        leaveDays: k,
        daysOff,
        efficiency: daysOff / k,
        holidays,
      })
    }
  }
  return out
}

const overlaps = (a: Bridge, b: Bridge) => a.start <= b.end && b.start <= a.end

/** Best first: most days off per leave day, then the longer break, then the earlier one. */
export function compareBridges(a: Bridge, b: Bridge): number {
  if (Math.abs(a.efficiency - b.efficiency) > EPSILON) return b.efficiency - a.efficiency
  if (a.daysOff !== b.daysOff) return b.daysOff - a.daysOff
  return a.start < b.start ? -1 : a.start > b.start ? 1 : 0
}

/**
 * The ranked suggestions. Of the options around the same days, only those worth
 * having are kept: one is dropped when an overlapping option gives at least as
 * many days off for no more leave (and is strictly better at one of the two).
 * What remains around each holiday is a ladder: 1 day → 4 off, 4 → 10, 8 → 16.
 */
export function findBridges(year: number, options: BridgeOptions): Bridge[] {
  const all = bridgeCandidates(year, options)
  const kept = all.filter(
    (a) =>
      !all.some(
        (b) =>
          b !== a &&
          overlaps(a, b) &&
          b.leaveDays <= a.leaveDays &&
          b.daysOff >= a.daysOff &&
          (b.leaveDays < a.leaveDays || b.daysOff > a.daysOff),
      ),
  )
  return kept.sort(compareBridges)
}

/**
 * Spends a leave budget on the set of non-overlapping bridges with the most days
 * off in total (fewest leave days on a tie). Exact, not greedy: a 0/1 knapsack
 * over breaks sorted by end date, where a break can follow only one that ended
 * at least a day before it starts.
 */
export function planYear(year: number, budget: number, options: { after?: IsoDate } = {}): VacationPlan {
  const cap = Math.max(0, Math.min(Math.floor(budget) || 0, MAX_LEAVE))
  const candidates = bridgeCandidates(year, { maxLeave: cap, after: options.after })
  if (cap === 0 || candidates.length === 0) return { bridges: [], leaveUsed: 0, daysOff: 0, leftover: cap }

  const items = candidates
    .map((b) => ({ b, s: toDayNumber(b.start), e: toDayNumber(b.end) }))
    .sort((x, y) => x.e - y.e || x.s - y.s)
  const ends = items.map((x) => x.e)
  // prev[i]: how many items end at least two days before item i starts (a free day between them).
  const prev = items.map(({ s }) => {
    let lo = 0
    let hi = ends.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (ends[mid]! < s - 1) lo = mid + 1
      else hi = mid
    }
    return lo
  })

  const width = cap + 1
  const dp = new Int32Array((items.length + 1) * width)
  for (let i = 1; i <= items.length; i++) {
    const { b } = items[i - 1]!
    const row = i * width
    const above = (i - 1) * width
    const base = prev[i - 1]! * width
    for (let budgetLeft = 0; budgetLeft <= cap; budgetLeft++) {
      let best = dp[above + budgetLeft]!
      if (b.leaveDays <= budgetLeft) {
        const take = dp[base + budgetLeft - b.leaveDays]! + b.daysOff
        if (take > best) best = take
      }
      dp[row + budgetLeft] = best
    }
  }

  const n = items.length
  const most = dp[n * width + cap]!
  let budgetLeft = 0
  while (dp[n * width + budgetLeft]! < most) budgetLeft++

  const chosen: Bridge[] = []
  let i = n
  while (i > 0 && budgetLeft >= 0) {
    if (dp[i * width + budgetLeft] === dp[(i - 1) * width + budgetLeft]) {
      i--
      continue
    }
    const { b } = items[i - 1]!
    chosen.push(b)
    budgetLeft -= b.leaveDays
    i = prev[i - 1]!
  }
  chosen.reverse()
  const leaveUsed = chosen.reduce((sum, b) => sum + b.leaveDays, 0)
  return { bridges: chosen, leaveUsed, daysOff: most, leftover: cap - leaveUsed }
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const

/**
 * "Mon 28 Dec", with the year when it differs from `year`. English, fixed
 * format, no Intl: the same on every device.
 */
export function formatDay(date: IsoDate, { year, weekday = true }: { year?: number; weekday?: boolean } = {}): string {
  const n = toDayNumber(date)
  const p = partsOf(n)
  const text = `${p.day} ${MONTHS[p.month - 1]}${year !== undefined && p.year !== year ? ` ${p.year}` : ""}`
  return weekday ? `${WEEKDAYS[weekdayOf(n)]} ${text}` : text
}

/** "Mon 28 Dec – Thu 31 Dec", or one day when both ends match. */
export function formatRange(from: IsoDate, to: IsoDate, options: { year?: number; weekday?: boolean } = {}): string {
  return from === to ? formatDay(from, options) : `${formatDay(from, options)} – ${formatDay(to, options)}`
}
