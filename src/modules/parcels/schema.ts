// Inputs and shared types for the parcels module. Client-safe.
import { z } from "zod"
import { parcelCarriers, type ParcelCarrier } from "./lib/carriers"
import { isIsoDay } from "./lib/dates"
import { manualStatuses, type ParcelStatus, type StatusTone } from "./lib/status"

export { parcelCarriers, manualStatuses }
export type { ParcelCarrier, ParcelStatus, StatusTone }

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-28.")

const fields = {
  number: z
    .string()
    .trim()
    .min(1, "Enter the tracking number.")
    .max(60, "That's too long for a tracking number.")
    .transform((v) => v.toUpperCase().replace(/[\s\-. ]/g, ""))
    .refine((v) => /^[A-Z0-9]{4,40}$/.test(v), "A tracking number is 4–40 letters and digits."),
  label: z.string().trim().max(80, "Keep the label under 80 characters."),
  carrier: z.enum(parcelCarriers, { error: "Pick a carrier." }),
  pickupPoint: z.string().trim().max(200, "Keep the pickup point under 200 characters."),
  pickupUntil: isoDay.nullable(),
}

export const createParcelInput = z.object({
  number: fields.number,
  label: fields.label.default(""),
  /** Omitted: detected from the number where its shape is reliable, else "other". */
  carrier: fields.carrier.optional(),
  /** Typed in for a manual carrier; the carrier's own replaces it when tracked. */
  pickupPoint: fields.pickupPoint.default(""),
  pickupUntil: fields.pickupUntil.default(null),
})

/** Only the fields given change. A new number or carrier starts tracking over. */
export const updateParcelInput = z.object({
  id: z.uuid(),
  number: fields.number.optional(),
  label: fields.label.optional(),
  carrier: fields.carrier.optional(),
  pickupPoint: fields.pickupPoint.optional(),
  pickupUntil: fields.pickupUntil.optional(),
})

export const parcelIdInput = z.object({ id: z.uuid() })

export const setStatusInput = z.object({
  id: z.uuid(),
  /** The owner's own: On the way, Arrived (ready for pickup) or Picked up. */
  status: z.enum(manualStatuses),
})

export const listParcelsInput = z.object({
  query: z.string().trim().max(100).optional(),
  /** Archived ones (picked up, delivered) too. */
  includeArchived: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(200),
})

export const fromTextInput = z.object({
  /** A message with a tracking number in it: "Z 123 4567 890 Headphones", a forwarded SMS or email. */
  text: z.string().trim().min(1, "Send the tracking number.").max(20_000),
})

export type ParcelEvent = {
  id: string
  source: "carrier" | "manual"
  day: string
  time: string | null
  status: ParcelStatus | null
  text: string
  location: string
}

export type Parcel = {
  id: string
  number: string
  /** "Z 123 4567 890". */
  numberLabel: string
  carrier: ParcelCarrier
  carrierLabel: string
  label: string
  /** The label, or "Zásilkovna Z 123 4567 890". */
  title: string
  status: ParcelStatus
  /** "Ready for pickup", "Picked up". */
  statusLabel: string
  tone: StatusTone
  /** The carrier's own words for the latest event. */
  statusText: string
  statusChangedAt: string
  pickupPoint: string
  pickupUntil: string | null
  expectedOn: string | null
  /** Status set by hand last. */
  manual: boolean
  /** Tracked automatically now (a carrier with a provider, its key set, not finished or past 30 days). */
  auto: boolean
  /** The carrier's own tracking page. */
  trackUrl: string | null
  lastCheckedAt: string | null
  nextCheckAt: string | null
  checkError: string
  archivedAt: string | null
  createdAt: string
}

export type ParcelDetail = Parcel & {
  events: ParcelEvent[]
  /** "Česká pošta's public tracking service", or null in manual mode. */
  source: string | null
  /** Why it isn't automatic, in manual mode. */
  manualReason: string | null
  /** The owner's calendar day, for "until 28 Dec" and overdue pickup deadlines. */
  today: string
}

export type CreateResult = { parcel: ParcelDetail; duplicate: boolean }
