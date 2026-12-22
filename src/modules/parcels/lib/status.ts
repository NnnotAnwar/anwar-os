// Statuses, how they read, and when the background check runs. Pure.
import { parcelStatuses, type ParcelStatus } from "@/db/schema/parcels"

export { parcelStatuses, type ParcelStatus }

export const statusLabels: Record<ParcelStatus, string> = {
  pending: "Waiting for the carrier",
  in_transit: "On the way",
  out_for_delivery: "Out for delivery",
  ready_for_pickup: "Ready for pickup",
  delivered: "Delivered",
  exception: "Needs attention",
  returned: "Returning to sender",
}

/** "Picked up" when it waited at a point (or the owner said so), "Delivered" otherwise. */
export function statusLabel(status: ParcelStatus, pickupPoint = "") {
  if (status === "delivered" && pickupPoint) return "Picked up"
  return statusLabels[status]
}

export type StatusTone = "ready" | "moving" | "waiting" | "problem" | "done"

export const statusTone: Record<ParcelStatus, StatusTone> = {
  pending: "waiting",
  in_transit: "moving",
  out_for_delivery: "moving",
  ready_for_pickup: "ready",
  delivered: "done",
  exception: "problem",
  returned: "problem",
}

/** Nothing more will happen: the check stops and a delivered parcel is archived. */
export const FINAL: readonly ParcelStatus[] = ["delivered", "returned"]
export const isFinal = (status: ParcelStatus) => FINAL.includes(status)

/** Statuses osbot sends a card for when a parcel reaches them (once each). */
export const NOTIFY: readonly ParcelStatus[] = ["in_transit", "out_for_delivery", "ready_for_pickup", "delivered", "exception", "returned"]

/** The owner's own buttons in manual mode (and anywhere: "Arrived", "Picked up"). */
export const manualStatuses = ["in_transit", "ready_for_pickup", "delivered"] as const satisfies readonly ParcelStatus[]
export type ManualStatus = (typeof manualStatuses)[number]
export const manualLabels: Record<ManualStatus, string> = {
  in_transit: "On the way",
  ready_for_pickup: "Arrived",
  delivered: "Picked up",
}

/** How the list sorts: ready first, then moving, waiting, problems; finished last. */
const RANK: Record<ParcelStatus, number> = {
  ready_for_pickup: 0,
  out_for_delivery: 1,
  exception: 2,
  in_transit: 3,
  pending: 4,
  returned: 5,
  delivered: 6,
}
export const statusRank = (status: ParcelStatus) => RANK[status]

/** Days after it was added that a parcel is still checked automatically. */
export const TRACK_DAYS = 30

const MINUTE = 60_000
const HOUR = 60 * MINUTE

/**
 * When to check next, or null to stop: every 30 minutes while it's new or
 * moving (added or changed in the last 2 days), hourly within a week, every
 * 3 hours after that; never after a final status or 30 days. A failed check
 * backs off: 30 min, 1 h, 2 h… up to 6 h. A carrier's own minimum (DHL's free
 * quota) stretches it.
 */
export function nextCheck(p: {
  status: ParcelStatus
  createdAt: Date
  statusChangedAt: Date
  failures: number
  now: Date
  minIntervalMs?: number
}): Date | null {
  const { now } = p
  if (isFinal(p.status)) return null
  if (now.getTime() - p.createdAt.getTime() > TRACK_DAYS * 24 * HOUR) return null
  const recent = Math.max(p.createdAt.getTime(), p.statusChangedAt.getTime())
  const quiet = now.getTime() - recent
  let wait = quiet < 2 * 24 * HOUR ? 30 * MINUTE : quiet < 7 * 24 * HOUR ? HOUR : 3 * HOUR
  if (p.failures > 0) wait = Math.max(wait, Math.min(30 * MINUTE * 2 ** (p.failures - 1), 6 * HOUR))
  wait = Math.max(wait, p.minIntervalMs ?? 0)
  return new Date(now.getTime() + wait)
}
