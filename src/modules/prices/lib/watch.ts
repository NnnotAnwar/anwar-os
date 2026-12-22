// The rules of a price watch, pure and unit-tested (watch.test.ts): what a
// check's outcome does to the watch's status, when it is checked next (rarely,
// with jitter), and whether a new price deserves a Telegram alert.

import { parseAmount } from "@/modules/budget/lib/money"
import type { Availability } from "./parse"

export const alertModes = ["drop", "target", "stock"] as const
/** "drop" = any drop (or back in stock); "target" = at or below the target price; "stock" = back in stock only. */
export type AlertMode = (typeof alertModes)[number]

export const watchStatuses = ["pending", "ok", "unavailable"] as const
export type WatchStatus = (typeof watchStatuses)[number]

export const unavailableReasons = ["blocked", "robots", "no-price", "not-found", "unreachable", "invalid"] as const
export type UnavailableReason = (typeof unavailableReasons)[number]

/** What one check came back with. "error" is transient (a timeout, a 5xx): the watch keeps its state. */
export type CheckOutcome = { kind: "ok" } | { kind: "error" } | { kind: UnavailableReason }

export const reasonLabels: Record<UnavailableReason, string> = {
  blocked: "The shop blocks automated requests.",
  robots: "The shop's robots.txt asks bots not to visit this page.",
  "no-price": "The page has no machine-readable price (it may load it with JavaScript).",
  "not-found": "The page is gone (404).",
  unreachable: "The page hasn't answered for a while.",
  invalid: "That link can't be fetched.",
}

/** Active watches per owner. */
export const MAX_WATCHES = 50
/** A watch with a price: every 6–12 h. */
export const OK_HOURS: [number, number] = [6, 12]
/** No price on the page: once a day or so, in case the shop adds structured data. */
export const NO_PRICE_HOURS: [number, number] = [24, 36]
/** Blocked or robots.txt says no: every 3–4 days, never more. */
export const BLOCKED_HOURS: [number, number] = [72, 96]
/** Transient errors back off from 30 minutes, up to the normal interval. */
export const RETRY_MINUTES = 30
/** After this many transient failures in a row the watch shows "unreachable". */
export const MAX_FAILURES = 3
/** "Check now" reuses a check younger than this (the cache). */
export const FRESH_MINUTES = 15

const HOUR = 3_600_000

function within([low, high]: [number, number], random: () => number) {
  return (low + (high - low) * random()) * HOUR
}

/** When to check again after `outcome` (failures counts this one). Jittered, so watches spread out. */
export function nextCheckAt(now: Date, outcome: CheckOutcome, failures: number, random: () => number = Math.random): Date {
  switch (outcome.kind) {
    case "ok":
      return new Date(now.getTime() + within(OK_HOURS, random))
    case "error": {
      const backoff = RETRY_MINUTES * 60_000 * 2 ** Math.max(0, failures - 1)
      return new Date(now.getTime() + Math.min(backoff, OK_HOURS[0] * HOUR) * (0.9 + 0.2 * random()))
    }
    case "no-price":
    case "unreachable":
    case "not-found":
      return new Date(now.getTime() + within(NO_PRICE_HOURS, random))
    default:
      return new Date(now.getTime() + within(BLOCKED_HOURS, random))
  }
}

/** The status a watch takes after `outcome`; null for a transient error that leaves it as it was. */
export function statusAfter(outcome: CheckOutcome, failures: number): { status: WatchStatus; reason: UnavailableReason | null } | null {
  if (outcome.kind === "ok") return { status: "ok", reason: null }
  if (outcome.kind === "error") return failures >= MAX_FAILURES ? { status: "unavailable", reason: "unreachable" } : null
  return { status: "unavailable", reason: outcome.kind }
}

/** The HTTP status of a refused request as an outcome: blocked, gone or transient. */
export function outcomeOfStatus(status: number | null): CheckOutcome {
  if (status === 401 || status === 403 || status === 429 || status === 451) return { kind: "blocked" }
  if (status === 404 || status === 410) return { kind: "not-found" }
  return { kind: "error" }
}

export type Observation = { priceMinor: number | null; currency: string | null; availability: Availability }

export type AlertReason = "drop" | "target" | "stock"

/**
 * Whether the change from `previous` to `current` is worth a Telegram card,
 * per the watch's mode. The first price of a watch never is (you just added
 * it); a change of currency isn't a drop.
 */
export function alertFor(
  settings: { mode: AlertMode; targetMinor: number | null },
  previous: Observation | null,
  current: Observation,
): AlertReason | null {
  if (!previous || current.priceMinor === null) return null
  const before = previous.currency === current.currency ? previous.priceMinor : null
  const dropped = before !== null && current.priceMinor < before
  const restocked = previous.availability === "out_of_stock" && current.availability === "in_stock"
  switch (settings.mode) {
    case "drop":
      return dropped ? "drop" : restocked ? "stock" : null
    case "stock":
      return restocked ? "stock" : null
    case "target": {
      const target = settings.targetMinor
      if (target === null || current.priceMinor > target) return null
      return dropped || restocked || before === null || before > target ? "target" : null
    }
  }
}

/** Is `price` the lowest so far (no earlier price in the same currency was lower)? */
export function isLowest(price: number, earlier: number[]) {
  return earlier.length > 0 && earlier.every((p) => price <= p)
}

/**
 * A target price typed after the link ("/watch <link> 7500", "… 7 499 Kč"),
 * in minor units; null when the text doesn't end in an amount.
 */
export function targetFromText(text: string): number | null {
  const m = /(?:^|\s)(\d[\d\s.,]*(?:\s*(?:kč|czk|€|eur|\$|usd|zł|pln|£|gbp))?)(?:,-)?\s*$/i.exec(text.trim())
  if (!m) return null
  const parsed = parseAmount(m[1]!.replace(/[.,]-$/, ""))
  return parsed && parsed.sign !== "-" && parsed.minor > 0 ? parsed.minor : null
}

/** Points kept in the history: a new point when the price or stock changes, else at most one a day. */
export function needsPoint(last: (Observation & { at: Date }) | null, current: Observation, now: Date) {
  if (!last) return true
  if (last.priceMinor !== current.priceMinor || last.currency !== current.currency || last.availability !== current.availability) return true
  return now.getTime() - last.at.getTime() >= 20 * HOUR
}
