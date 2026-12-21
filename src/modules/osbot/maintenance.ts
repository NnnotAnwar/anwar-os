import "server-only"
import { hasModule, runModuleAction } from "@/core/module-actions"
import { categoryEmoji } from "@/modules/maintenance/lib/categories"
import { formatShortDate } from "@/modules/maintenance/lib/dates"
import type { ItemsList } from "@/modules/maintenance/schema"

// The maintenance line in the morning brief (something due today or overdue)
// and in the weekly review (what comes due next week). Read through the
// maintenance module's own upcoming action; runs inside actAs(owner).

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** The card lists this many by name; the rest is a count. */
const SHOWN = 3

export type MaintenanceLine = {
  overdue: number
  /** Due within the line's window (today for the brief, through next Sunday for the weekly review). */
  due: number
  /** Overdue first, then soonest: "🚗 STK · 24 Dec". */
  items: { title: string; emoji: string; dueOn: string; dateLabel: string; overdue: boolean }[]
  url: string
}

/** Overdue items and those due within `days` days from today; null without the module or when there are none. */
export async function maintenanceLine(days: number): Promise<MaintenanceLine | null> {
  if (!(await hasModule("maintenance"))) return null
  const { items } = await runModuleAction<ItemsList>("maintenance", "upcoming", { days, includeOverdue: true })
  if (!items.length) return null
  const overdue = items.filter((i) => i.status.tone === "overdue").length
  return {
    overdue,
    due: items.length - overdue,
    items: items.slice(0, SHOWN).map((i) => ({
      title: i.title,
      emoji: categoryEmoji[i.category],
      dueOn: i.status.effectiveOn,
      dateLabel: formatShortDate(i.status.effectiveOn),
      overdue: i.status.tone === "overdue",
    })),
    url: `${baseUrl()}/app/maintenance`,
  }
}
