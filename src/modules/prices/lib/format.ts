// Prices as people read them: Czech crowns the Czech way ("7 990 Kč"), other
// currencies the app's way ("€129.90"). Pure; shared by the app and osbot.

import { formatMoney } from "@/modules/budget/lib/money"

const localeOf = (currency: string) => (currency === "CZK" ? "cs" : "en")

/** "7 990 Kč", "€129.90". Spaces are plain, so Telegram and tests see one kind. */
export function formatPrice(minor: number, currency: string) {
  return formatMoney(minor, currency, localeOf(currency)).replace(/[  ]/g, " ")
}

/** A change without the currency: "−1 000", "+250", "−12.50". */
export function formatDelta(minor: number, currency: string) {
  const whole = minor % 100 === 0
  const text = new Intl.NumberFormat(localeOf(currency), {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
    signDisplay: "exceptZero",
  }).format(minor / 100)
  return text.replace(/[  ]/g, " ").replace(/^-/, "−")
}

/** From one price to another as a percentage: −11.1 for 8990 → 7990; null without a start. */
export function percentChange(from: number | null, to: number | null) {
  if (from === null || to === null || from <= 0) return null
  return Math.round(((to - from) / from) * 1000) / 10
}

/** "−11.1 %", "+3 %", "0 %". */
export function formatPercent(value: number) {
  const text = new Intl.NumberFormat("en", { maximumFractionDigits: 1, signDisplay: "exceptZero" }).format(value)
  return `${text.replace(/^-/, "−")} %`
}
