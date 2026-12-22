import "server-only"
import type { BadgeLoader } from "@/core/module"
import { activeParcels } from "./actions"

/** Parcels waiting at a pickup point; nothing otherwise. */
export const badge: BadgeLoader = async () => {
  const { parcels } = await activeParcels()
  const ready = parcels.filter((p) => p.status === "ready_for_pickup").length
  return ready ? { count: ready, label: "to pick up" } : null
}
