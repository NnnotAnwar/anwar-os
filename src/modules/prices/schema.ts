// Inputs and shared types for the price watch. Client-safe.
import { z } from "zod"
import type { Availability } from "./lib/parse"
import { alertModes, type AlertMode, type AlertReason, type UnavailableReason, type WatchStatus } from "./lib/watch"

export { alertModes }
export type { AlertMode, AlertReason, Availability, UnavailableReason, WatchStatus }

const MAX_MINOR = 1_000_000_000_000

/** A product page: a full http(s) link ("alza.cz/…" gets https://). */
export const watchUrl = z
  .string()
  .trim()
  .min(1, "Paste the product's link.")
  .max(2000, "That link is too long.")
  .transform((v) => (/^https?:\/\//i.test(v) ? v : `https://${v}`))
  .pipe(z.url({ protocol: /^https?$/, error: "Use a web link to the product (https://…)." }))

const targetMinor = z.number().int("Prices are whole minor units.").min(1, "Set a target above zero.").max(MAX_MINOR, "That's too large.")

export const createWatchInput = z.object({
  url: watchUrl,
  /** "drop" = any drop (and back in stock), "target" = at or below targetMinor, "stock" = back in stock only. */
  alertMode: z.enum(alertModes).default("drop"),
  /** In the product's currency (minor units); needed for "target". */
  targetMinor: targetMinor.nullable().default(null),
})

export const updateWatchInput = z.object({
  id: z.uuid(),
  alertMode: z.enum(alertModes).optional(),
  targetMinor: targetMinor.nullable().optional(),
  title: z.string().trim().min(1, "Give it a name.").max(200, "Keep the name under 200 characters.").optional(),
})

export const watchIdInput = z.object({ id: z.uuid() })

export const listWatchesInput = z.object({
  query: z.string().trim().max(100).optional(),
  /** Stopped watches too (default). */
  includeStopped: z.boolean().default(true),
  limit: z.number().int().min(1).max(200).default(200),
})

export const giftWatchesInput = z.object({ giftIds: z.array(z.uuid()).max(200) })

export const watchGiftInput = z.object({
  giftId: z.uuid(),
  url: watchUrl,
})

export const unwatchGiftInput = z.object({ giftId: z.uuid() })

export type Price = { minor: number; currency: string }

export type PriceWatch = {
  id: string
  url: string
  title: string
  imageUrl: string
  /** "Alza", "IKEA", or the domain. */
  shop: string
  /** The last price read (kept while the page is unavailable). */
  price: Price | null
  /** "7 990 Kč". */
  priceLabel: string | null
  availability: Availability
  status: WatchStatus
  reason: UnavailableReason | null
  /** Why the price is unavailable, in a sentence. */
  reasonLabel: string | null
  alertMode: AlertMode
  targetMinor: number | null
  targetLabel: string | null
  active: boolean
  /** The People gift idea this watch keeps priced, if any. */
  giftId: string | null
  /** The lowest price ever seen in the current currency. */
  lowest: (Price & { at: string }) | null
  lowestLabel: string | null
  /** The first price seen, for "since you started watching". */
  first: (Price & { at: string }) | null
  /** % from the first price to the current one (−11.1); null without both. */
  changePercent: number | null
  checkedAt: string | null
  nextCheckAt: string
  createdAt: string
}

export type PricePoint = { id: string; at: string; minor: number; currency: string; availability: Availability }

export type WatchDetail = PriceWatch & {
  /** Oldest first, the last two years. */
  points: PricePoint[]
}

export type WatchesList = { watches: PriceWatch[]; max: number }

/** What create / watchGift return. */
export type AddResult = { watch: WatchDetail; duplicate: boolean }

/** The People gift idea's view of its watch. */
export type GiftWatch = {
  giftId: string
  watchId: string
  active: boolean
  status: WatchStatus
  priceLabel: string | null
  lowestLabel: string | null
  reasonLabel: string | null
  checkedAt: string | null
  href: string
}
