import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

const DAY = 86_400_000

/** Active watches at a new lowest price (below where they started), reached in the last 7 days. */
export const badge: BadgeLoader = async () => {
  const { watches } = await actions.list.handler({ includeStopped: false, limit: 200 })
  const week = Date.now() - 7 * DAY
  const drops = watches.filter(
    (w) =>
      w.price &&
      w.lowest &&
      w.first &&
      w.price.minor === w.lowest.minor &&
      w.price.minor < w.first.minor &&
      new Date(w.lowest.at).getTime() >= week,
  ).length
  return drops > 0 ? { count: drops, label: drops === 1 ? "drop" : "drops" } : null
}
