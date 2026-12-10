import type { MoneyFlowPeriod } from "../schema"

/** The money-flow page's URL for a period (null: this month), keeping the subcategory switch. */
export function flowHref(period: MoneyFlowPeriod | null, details: boolean) {
  const q = new URLSearchParams()
  if (period?.kind === "month") q.set("month", period.month)
  if (period?.kind === "year") q.set("year", String(period.year))
  if (!details) q.set("details", "0")
  const s = q.toString()
  return s ? `/app/budget/flow?${s}` : "/app/budget/flow"
}
