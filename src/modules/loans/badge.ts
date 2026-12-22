import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

/** Open entries past their return or reminder day; nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const { loans } = await actions.list.handler({ limit: 1000 })
  const overdue = loans.filter((loan) => loan.state.tone === "overdue").length
  return overdue ? { count: overdue, label: "overdue" } : null
}
