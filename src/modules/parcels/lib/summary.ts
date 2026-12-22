// One line about where a parcel is, shared by the list, Today and osbot's
// cards. Pure and client-safe.
import type { Parcel } from "../schema"
import { daysBetween, relativeDay, untilLabel } from "./dates"

type Summarised = Pick<Parcel, "status" | "statusLabel" | "pickupPoint" | "pickupUntil" | "expectedOn">

/** "Ready for pickup at Z-BOX Anděl · until 28 Dec", "On the way · expected tomorrow". */
export function cardLine(parcel: Summarised, today: string) {
  const parts = [parcel.status === "ready_for_pickup" && parcel.pickupPoint ? `${parcel.statusLabel} at ${parcel.pickupPoint}` : parcel.statusLabel]
  if (parcel.status === "ready_for_pickup" && parcel.pickupUntil) parts.push(untilLabel(parcel.pickupUntil, today))
  if (parcel.expectedOn && ["pending", "in_transit", "out_for_delivery"].includes(parcel.status) && parcel.expectedOn >= today) {
    parts.push(`expected ${relativeDay(parcel.expectedOn, today)}`)
  }
  return parts.join(" · ")
}

/** The pickup deadline is today, tomorrow or past: worth a warning colour. */
export function pickupSoon(parcel: Pick<Parcel, "status" | "pickupUntil">, today: string) {
  return parcel.status === "ready_for_pickup" && parcel.pickupUntil !== null && daysBetween(today, parcel.pickupUntil) <= 1
}
