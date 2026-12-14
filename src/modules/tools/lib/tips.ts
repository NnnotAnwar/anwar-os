/**
 * Splitting a shift's tips between the people who worked it. Pure.
 *
 * First the set-asides come off the top (e.g. 10 % for the kitchen), each
 * rounded to the nearest step. The rest is the people's pool. Shares of the
 * pool are proportional to hours; with no hours given anywhere, everyone gets
 * an equal share. A person can be given an agreed adjustment ("500 less than
 * the others"): the adjustments come out of the pool first, the remainder is
 * split by weight, and each adjustment is added back, so the difference holds.
 *
 * Amounts are whole multiples of `step` (1 or 10 CZK; adjustments that aren't
 * multiples of the step carry through as typed), found with the largest-
 * remainder method. Set-asides + shares + `leftover` always equal the total.
 */

import { formatNumber } from "./format"

export type TipsPerson = {
  name: string
  hours: number | null
  /** Agreed Kč more (positive) or less (negative) than the person's share would be. */
  adjust?: number
}

export type TipsCut = { label: string; percent: number }

export type TipsCutShare = TipsCut & { amount: number }

export type TipsShare = {
  name: string
  hours: number | null
  amount: number
  /** The agreed adjustment already included in `amount` (0 when none). */
  adjust: number
  /** amount ÷ hours, when hours were given. */
  perHour: number | null
}

export type TipsSplit = {
  cuts: TipsCutShare[]
  shares: TipsShare[]
  /** "hours" when shares follow hours, "equal" when nobody has hours. */
  mode: "hours" | "equal"
  /** What the people get together (the sum of `shares`). */
  pool: number
  /** What can't be split in whole steps (normally less than one step). */
  leftover: number
  /** Hours mode: the pool per hour, before adjustments. */
  perHour: number | null
  /** Equal mode: one share, before adjustments. */
  each: number | null
}

export type TipsProblem = "no-total" | "bad-cuts" | "cuts-over-100" | "no-people" | "missing-hours" | "adjust-too-big"

const cents = (value: number) => Math.round(value * 100) / 100
/** Guards Math.floor / Math.round against 0.1 + 0.2 style noise. */
const clean = (value: number) => Math.round(value * 1e6) / 1e6

/** Hands out `units` in proportion to `weights`, largest remainders first; ties go to whoever is listed first. */
function apportion(units: number, weights: number[]): number[] {
  const weightSum = weights.reduce((a, b) => a + b, 0)
  const exact = weights.map((w) => clean((units * w) / weightSum))
  const floors = exact.map(Math.floor)
  let left = units - floors.reduce((a, b) => a + b, 0)
  const order = exact.map((value, i) => ({ i, rest: value - floors[i]! })).sort((a, b) => b.rest - a.rest || a.i - b.i)
  for (const { i } of order) {
    if (left <= 0) break
    floors[i]! += 1
    left -= 1
  }
  return floors
}

/** `total` and the result in currency units (CZK); `cuts` percentages are 0–100. */
export function splitTips(total: number, people: TipsPerson[], step = 1, cuts: TipsCut[] = []): TipsSplit | TipsProblem {
  if (!Number.isFinite(total) || total <= 0) return "no-total"
  if (cuts.some((c) => !Number.isFinite(c.percent) || c.percent < 0 || c.percent > 100)) return "bad-cuts"
  if (clean(cuts.reduce((a, c) => a + c.percent, 0)) > 100) return "cuts-over-100"
  const crew = people.filter((p) => p.name.trim() || (p.hours ?? 0) > 0)
  if (crew.length === 0) return "no-people"
  const withHours = crew.filter((p) => p.hours !== null && p.hours > 0)
  const mode = withHours.length === 0 ? "equal" : "hours"
  // Some with hours and some without is a typo more often than intent: ask.
  if (mode === "hours" && withHours.length !== crew.length) return "missing-hours"

  const units = Math.floor(clean(cents(total) / step))
  // Each set-aside to the nearest step. With a tiny total, rounding up could take
  // more than there is: give back from those rounded up the most.
  const cutExact = cuts.map((c) => clean((total * c.percent) / 100 / step))
  const cutUnits = cutExact.map(Math.round)
  let over = cutUnits.reduce((a, b) => a + b, 0) - units
  const byRoundUp = cutUnits.map((u, j) => ({ j, up: u - cutExact[j]! })).sort((a, b) => b.up - a.up || b.j - a.j)
  for (let k = 0; over > 0; k = (k + 1) % byRoundUp.length) {
    const { j } = byRoundUp[k]!
    if (cutUnits[j]! > 0) {
      cutUnits[j]! -= 1
      over -= 1
    }
  }
  const pool = (units - cutUnits.reduce((a, b) => a + b, 0)) * step

  const adjusts = crew.map((p) => cents(p.adjust ?? 0))
  const base = cents(pool - adjusts.reduce((a, b) => a + b, 0))
  if (base < 0) return "adjust-too-big"
  const weights = crew.map((p) => (mode === "hours" ? p.hours! : 1))
  const baseUnits = apportion(Math.floor(clean(base / step)), weights)
  const amounts = baseUnits.map((u, i) => cents(u * step + adjusts[i]!))
  if (amounts.some((a) => a < 0)) return "adjust-too-big"

  const shared = cents(amounts.reduce((a, b) => a + b, 0))
  const cutShares = cuts.map((c, j) => ({ label: c.label.trim(), percent: c.percent, amount: cutUnits[j]! * step }))
  const totalHours = mode === "hours" ? weights.reduce((a, b) => a + b, 0) : null
  return {
    mode,
    cuts: cutShares,
    shares: crew.map((p, i) => ({
      name: p.name.trim(),
      hours: p.hours,
      amount: amounts[i]!,
      adjust: adjusts[i]!,
      perHour: mode === "hours" ? amounts[i]! / p.hours! : null,
    })),
    pool: shared,
    leftover: cents(total - cutShares.reduce((a, c) => a + c.amount, 0) - shared),
    perHour: totalHours ? base / totalHours : null,
    each: mode === "equal" ? base / crew.length : null,
  }
}

/** Saved crew names (localStorage JSON) → a clean list; anything malformed reads as no crew. */
export function parseCrew(raw: string | null): string[] {
  if (!raw) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return value
      .filter((v): v is string => typeof v === "string")
      .map((v) => v.trim())
      .filter(Boolean)
      .slice(0, 30)
  } catch {
    return []
  }
}

/** Saved set-asides (localStorage JSON) → rows as typed, or null when nothing (valid) was saved. An empty list is a valid save. */
export function parseCuts(raw: string | null): { label: string; percent: string }[] | null {
  if (!raw) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return null
    return value
      .filter(
        (v): v is { label: string; percent: string } =>
          typeof v === "object" && v !== null && typeof v.label === "string" && typeof v.percent === "string",
      )
      .map((v) => ({ label: v.label.trim(), percent: v.percent.trim() }))
      .slice(0, 20)
  } catch {
    return null
  }
}

/** "+200" / "−500". */
export function formatAdjust(value: number): string {
  return `${value > 0 ? "+" : ""}${formatNumber(value, 2)}`
}

/**
 * A short plain-text summary for the crew's group chat, e.g.
 * "Tips 14 Dec · 6 000 Kč\nKitchen 10 % 600\nAnwar 1 767 (7.5 h)\nPetr 1 266 (−500)".
 * People without a name are "Person 1", "Person 2"… by their place in the split.
 */
export function tipsSummary(total: number, split: TipsSplit, date: Date): string {
  const format = formatNumber
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" }).format(date)
  const lines = [`Tips ${day} · ${format(total, 2)} Kč`]
  split.cuts.forEach((cut, j) => {
    lines.push(`${cut.label || `Set-aside ${j + 1}`} ${format(cut.percent, 2)} % ${format(cut.amount, 2)}`)
  })
  split.shares.forEach((share, i) => {
    const notes = [
      share.hours !== null && split.mode === "hours" ? `${format(share.hours, 2)} h` : null,
      share.adjust ? formatAdjust(share.adjust) : null,
    ].filter(Boolean)
    lines.push(`${share.name || `Person ${i + 1}`} ${format(share.amount, 2)}${notes.length ? ` (${notes.join(", ")})` : ""}`)
  })
  if (split.leftover > 0) lines.push(`${format(split.leftover, 2)} Kč left over`)
  return lines.join("\n")
}
