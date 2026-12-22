import type { ParcelCarrier } from "../carriers"
import type { ParcelStatus } from "../status"

// The small interface every automatic carrier implements. Adding a carrier is
// one file with a `Provider` (a parser for its answer, tested with a fixture)
// and a line in ./index.ts; carriers without one stay in manual mode.

export type TrackEvent = {
  /** The carrier's local calendar day, "2026-12-20". */
  day: string
  /** "14:05", or null when the carrier gives only the day. */
  time: string | null
  /** What it means, when it means a status (a text message to the recipient doesn't). */
  status: ParcelStatus | null
  text: string
  location: string
}

export type Tracked = {
  ok: true
  status: ParcelStatus
  /** The carrier's words for the latest event. */
  statusText: string
  /** Newest first. */
  events: TrackEvent[]
  pickupPoint: string | null
  /** Last day to pick it up, "2026-12-28". */
  pickupUntil: string | null
  expectedOn: string | null
}

export type TrackFailure = {
  ok: false
  /**
   * not_found: the carrier doesn't know the number (yet: senders often hand it
   * over later); unavailable: down, slow or an answer we can't read;
   * rate_limited: try much later; rejected: the key was refused.
   */
  reason: "not_found" | "unavailable" | "rate_limited" | "rejected"
  /** Shown on the parcel: "Packeta doesn't know this number yet." */
  message: string
}

export type TrackResult = Tracked | TrackFailure

export type ProviderContext = {
  env: Record<string, string | undefined>
  fetch: typeof fetch
  /** Gives up after this long. */
  timeoutMs: number
}

export type Provider = {
  carrier: ParcelCarrier
  /** "Česká pošta's public tracking service", for the parcel page. */
  source: string
  /** The env var it needs, if any; without it the carrier is manual. */
  envKey: string | null
  /** At least this long between two checks of one parcel (a carrier's free quota). */
  minIntervalMs?: number
  track: (number: string, ctx: ProviderContext) => Promise<TrackResult>
}

export const failure = (reason: TrackFailure["reason"], message: string): TrackFailure => ({ ok: false, reason, message })

/** Trims a carrier's text to what the columns hold; collapses whitespace and drops tags. */
export function clean(value: unknown, max: number): string {
  if (typeof value !== "string" && typeof value !== "number") return ""
  const text = String(value)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** "2026-12-20T14:05:00+01:00" / "2026-12-20 14:05" → the wall-clock day and time as written. */
export function wallClock(value: unknown): { day: string; time: string | null } | null {
  if (typeof value !== "string") return null
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value.trim())
  if (!m) return null
  const time = m[2] && Number(m[2]) < 24 && Number(m[3]) < 60 ? `${m[2]}:${m[3]}` : null
  return { day: m[1]!, time }
}

/** A date-only "YYYY-MM-DD" (the first ten characters of an ISO stamp), or null. */
export function isoDay(value: unknown): string | null {
  if (typeof value !== "string") return null
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())
  return m ? m[1]! : null
}
