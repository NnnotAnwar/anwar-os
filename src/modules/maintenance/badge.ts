import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

/** Items overdue or due today; nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const { items } = await actions.upcoming.handler({ days: 0, includeOverdue: true })
  if (items.length === 0) return null
  const overdue = items.filter((i) => i.status.tone === "overdue").length
  return { count: items.length, label: overdue === items.length ? "overdue" : "due" }
}
