/**
 * The currency converter's arithmetic and wording. Pure: the rates come in as
 * data (loaded on the server from ČNB, see ../cnb-rates.ts) and everything
 * here runs in the browser on every keystroke.
 *
 * ČNB quotes every currency in koruna: `rate` CZK buys `units` units (1 EUR =
 * 24.495 CZK, 100 JPY = 14.048 CZK). A cross rate between two foreign
 * currencies goes through CZK, the same way the bank's own table is meant to
 * be read.
 */
import type { CnbFile } from "@/modules/budget/fx/cnb"
import { formatNumber, formatPrecise } from "./format"

export type FxSource = "base" | "daily" | "monthly"

export type FxCurrency = {
  code: string
  name: string
  /** ČNB quotes per 1, 10, 100, … units. */
  units: number
  /** CZK for `units` units. */
  rate: number
  source: FxSource
}

export type FxRates = {
  /** The daily fixing's declaration date, ISO (YYYY-MM-DD). */
  dailyDate: string
  /** The month (YYYY-MM) the "other currencies" list is valid for; null when it isn't loaded. */
  monthlyMonth: string | null
  /** CZK first, then the daily fixing, then the monthly list; each group by code. */
  currencies: FxCurrency[]
}

export const CZK: FxCurrency = { code: "CZK", name: "Czech Koruna", units: 1, rate: 1, source: "base" }

/**
 * Merges the daily fixing and the monthly list into one table. A currency in
 * both (shouldn't happen, ČNB keeps them apart) takes the daily rate.
 */
export function buildRates(
  daily: CnbFile,
  monthly: { file: CnbFile; validMonth: string } | null,
  nameOf: (code: string) => string,
): FxRates {
  const byCode = (a: FxCurrency, b: FxCurrency) => a.code.localeCompare(b.code)
  const toCurrency = (source: "daily" | "monthly") => (r: CnbFile["rates"][number]): FxCurrency => ({
    code: r.currency,
    name: nameOf(r.currency),
    units: r.units,
    rate: Number(r.rate),
    source,
  })
  const dailyList = daily.rates.map(toCurrency("daily")).sort(byCode)
  const known = new Set(dailyList.map((c) => c.code))
  const monthlyList = (monthly?.file.rates ?? [])
    .filter((r) => !known.has(r.currency))
    .map(toCurrency("monthly"))
    .sort(byCode)
  return {
    dailyDate: daily.date,
    monthlyMonth: monthlyList.length ? monthly!.validMonth : null,
    currencies: [CZK, ...dailyList, ...monthlyList],
  }
}

/** The currency's entry, or undefined when ČNB doesn't quote it. */
export function findCurrency(rates: FxRates, code: string): FxCurrency | undefined {
  return rates.currencies.find((c) => c.code === code)
}

/** CZK for one unit. */
export function czkPerUnit(c: FxCurrency): number {
  return c.rate / c.units
}

/** `amount` of `from` in `to`, through CZK. */
export function convert(amount: number, from: FxCurrency, to: FxCurrency): number {
  if (from.code === to.code) return amount
  return (amount * czkPerUnit(from)) / czkPerUnit(to)
}

/**
 * The rate line's left side quotes as many units as ČNB does ("100 JPY =
 * 14.048 CZK"), so the bank's own figure shows up unchanged; CZK is quoted per 1.
 */
export function quote(from: FxCurrency, to: FxCurrency): { quantity: number; value: number } {
  return { quantity: from.units, value: convert(from.units, from, to) }
}

/**
 * A rate: 3 decimals (ČNB's own precision, so its figures show unchanged), a
 * 4th under 10 when a cross rate has one, 4 significant digits under 1.
 */
export function formatRate(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs >= 10) return formatNumber(value, 3, 3)
  if (abs >= 1) return formatNumber(value, 4, 3)
  return formatPrecise(value, 4)
}

/**
 * A converted amount: two decimals, or enough to show three significant digits
 * of a value under one (1 CZK = 0.0408 EUR, not 0.04).
 */
export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  if (abs === 0 || abs >= 1) return formatNumber(value, 2, 2)
  const decimals = Math.min(10, Math.max(2, 2 - Math.floor(Math.log10(abs))))
  return formatNumber(value, decimals, 2)
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTHS_LONG = [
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
]

/** "2026-12-11" → "11 Dec 2026". */
export function formatIsoDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number)
  return `${d} ${MONTHS[(m ?? 1) - 1]} ${y}`
}

/** "2026-12" → "December 2026". */
export function formatIsoMonth(month: string): string {
  const [y, m] = month.split("-").map(Number)
  return `${MONTHS_LONG[(m ?? 1) - 1]} ${y}`
}

/**
 * Where a pair's rate comes from, in words: the daily fixing's date, the
 * monthly list's month, or both when the pair mixes them.
 */
export function rateBasis(from: FxCurrency, to: FxCurrency, rates: FxRates): string {
  const fixing = `ČNB fixing of ${formatIsoDay(rates.dailyDate)}`
  const monthly = rates.monthlyMonth ? `ČNB monthly rate for ${formatIsoMonth(rates.monthlyMonth)}` : "ČNB monthly rate"
  const foreign = [from, to].filter((c, i, all) => c.source !== "base" && all.findIndex((x) => x.code === c.code) === i)
  const monthlyOnes = foreign.filter((c) => c.source === "monthly")
  const dailyOnes = foreign.filter((c) => c.source === "daily")
  if (monthlyOnes.length === 0) return fixing
  if (dailyOnes.length === 0) return monthly
  return `${monthlyOnes.map((c) => c.code).join(", ")}: ${monthly} · ${dailyOnes.map((c) => c.code).join(", ")}: fixing of ${formatIsoDay(rates.dailyDate)}`
}

/** The currencies in the quick table, when ČNB quotes them. */
export const COMMON_CODES = ["CZK", "EUR", "USD", "GBP", "PLN", "CHF", "HUF", "UAH", "JPY"]
