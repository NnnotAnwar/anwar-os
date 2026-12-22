import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"
import { ENDING_DAYS } from "./lib/status"

/** Warranties ending within 30 days; nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const { items } = await actions.ending.handler({ days: ENDING_DAYS })
  if (items.length === 0) return null
  return { count: items.length, label: "ending" }
}
