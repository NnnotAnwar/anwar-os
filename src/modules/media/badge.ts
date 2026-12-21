import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

/** "2 in progress"; nothing when nothing is being read or watched. */
export const badge: BadgeLoader = async () => {
  const { statuses } = await actions.stats.handler({})
  return statuses.in_progress > 0 ? { count: statuses.in_progress, label: "in progress" } : null
}
