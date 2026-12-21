import "server-only"
import type { BadgeLoader } from "@/core/module"
import { actions } from "./actions"

/** "1 ongoing", or the trips still ahead ("2 planned"); nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const trips = await actions.list.handler({ limit: 200 })
  const ongoing = trips.filter((t) => t.status === "ongoing").length
  if (ongoing) return { count: ongoing, label: "ongoing" }
  const planned = trips.filter((t) => t.status === "planned").length
  return planned ? { count: planned, label: "planned" } : null
}
