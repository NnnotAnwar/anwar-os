import type { ParcelStatus } from "../status"
import { clean, failure, isoDay, wallClock, type Provider, type TrackEvent, type TrackResult } from "./types"

// DHL: the Shipment Tracking – Unified API (developer.dhl.com), free with a
// key from DHL's developer portal (DHL_API_KEY; 250 calls a day, at most one
// every 5 s, by default). Covers DHL Express, Parcel Germany (DHL Paket),
// eCommerce, Freight and Global Forwarding. One GET per check:
//   https://api-eu.dhl.com/track/shipments?trackingNumber=<number>&language=en&requesterCountryCode=CZ
// with the header DHL-API-Key. The answer: { shipments: [{ status, events,
// estimatedTimeOfDelivery, … }] }, each status / event { timestamp, location:
// { address: { addressLocality } }, statusCode: pre-transit | transit |
// delivered | failure | unknown, status, description }.

export const DHL_URL = "https://api-eu.dhl.com/track/shipments"
/** Hourly at most per parcel: the free quota is 250 calls a day. */
export const DHL_MIN_INTERVAL_MS = 60 * 60_000

type DhlStatus = {
  timestamp?: unknown
  location?: { address?: { addressLocality?: unknown } }
  statusCode?: unknown
  status?: unknown
  description?: unknown
}

/** DHL's coarse code, refined by its words (pick-up, out for delivery, return). */
function statusOf(s: DhlStatus): ParcelStatus | null {
  const words = `${clean(s.status, 300)} ${clean(s.description, 300)}`.toLowerCase()
  const code = typeof s.statusCode === "string" ? s.statusCode : ""
  if (/return(ed)? to (the )?sender|returned|zurück/.test(words)) return "returned"
  if (code === "delivered") return "delivered"
  if (code === "failure") return "exception"
  if (/ready for (pick[- ]?up|collection)|available for pick[- ]?up|zur abholung|abholbereit/.test(words)) return "ready_for_pickup"
  if (/out for delivery|with (the )?(delivery )?courier|zustellfahrzeug|in zustellung/.test(words)) return "out_for_delivery"
  if (code === "transit") return "in_transit"
  if (code === "pre-transit") return "pending"
  return null
}

function eventOf(s: DhlStatus): TrackEvent | null {
  const when = wallClock(s.timestamp)
  if (!when) return null
  const text = clean(s.description, 300) || clean(s.status, 300)
  if (!text) return null
  return { ...when, status: statusOf(s), text, location: clean(s.location?.address?.addressLocality, 200) }
}

/**
 * When it happened, for ordering: the timestamp itself when it carries an
 * offset ("…+01:00", "…Z"), else its wall clock read as UTC (no better guess).
 */
function instantOf(timestamp: unknown, { day, time }: TrackEvent) {
  const withZone = typeof timestamp === "string" && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(timestamp.trim()) ? Date.parse(timestamp.trim()) : NaN
  return Number.isNaN(withZone) ? Date.parse(`${day}T${time ?? "00:00"}:00Z`) : withZone
}

/** Parses the Unified API's answer. Pure. */
export function parseDhl(json: unknown): TrackResult {
  const shipment = (json as { shipments?: unknown[] } | null)?.shipments?.[0] as
    | { status?: DhlStatus; events?: DhlStatus[]; estimatedTimeOfDelivery?: unknown }
    | undefined
  if (!shipment || typeof shipment !== "object") return failure("not_found", "DHL doesn't know this number yet.")
  // Newest first by the real moment: a parcel crossing time zones has local
  // clocks that run out of order (left Leipzig at 01:00, reached New York at
  // 22:00 the day before). Each event keeps its own local day and time.
  const events = (Array.isArray(shipment.events) ? shipment.events : [])
    .flatMap((s) => {
      const event = eventOf(s)
      return event ? [{ event, at: instantOf(s.timestamp, event) }] : []
    })
    .sort((a, b) => b.at - a.at)
    .map((e) => e.event)
  const current = shipment.status ?? {}
  const status = statusOf(current) ?? events.find((e) => e.status)?.status ?? "pending"
  if (!events.length) {
    const only = eventOf(current)
    if (only) events.push(only)
  }
  return {
    ok: true,
    status,
    statusText: clean(current.description, 300) || clean(current.status, 300),
    events,
    pickupPoint: null,
    pickupUntil: null,
    expectedOn: status === "delivered" ? null : isoDay(shipment.estimatedTimeOfDelivery),
  }
}

export const dhl: Provider = {
  carrier: "dhl",
  source: "DHL's Shipment Tracking API",
  envKey: "DHL_API_KEY",
  minIntervalMs: DHL_MIN_INTERVAL_MS,
  track: async (number, { env, fetch, timeoutMs }) => {
    const key = env.DHL_API_KEY?.trim()
    if (!key) return failure("rejected", "Set DHL_API_KEY to track DHL parcels.")
    const url = new URL(DHL_URL)
    url.search = new URLSearchParams({ trackingNumber: number, language: "en", requesterCountryCode: "CZ" }).toString()
    let res: Response
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json", "DHL-API-Key": key } })
    } catch {
      return failure("unavailable", "DHL didn't answer. It's checked again later.")
    }
    if (res.status === 404) return failure("not_found", "DHL doesn't know this number yet.")
    if (res.status === 401 || res.status === 403) return failure("rejected", "DHL refused the API key (DHL_API_KEY).")
    if (res.status === 429) return failure("rate_limited", "DHL's daily quota is used up. It's checked again later.")
    if (!res.ok) return failure("unavailable", `DHL answered ${res.status}. It's checked again later.`)
    try {
      return parseDhl(await res.json())
    } catch {
      return failure("unavailable", "DHL sent an answer that couldn't be read.")
    }
  },
}
