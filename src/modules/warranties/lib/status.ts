// A purchase's state on a given day: the chip on the list, the views (Active,
// Expired), the badge and the reminders. Pure; client-safe.
//
//   claimed  a claim is open with the shop, or one closed the purchase
//            (replaced or refunded): no reminders, it isn't "ending" any more;
//   expired  the last covered day has passed;
//   ending   within ENDING_DAYS of the end (the badge counts these);
//   active   under warranty.
// A repaired or rejected claim leaves the warranty running as before.

import type { WarrantyClaimOutcome } from "@/db/schema/warranties"
import { daysBetween, formatDate } from "./dates"

/** "Ending soon" = this many days or fewer before the end. */
export const ENDING_DAYS = 30

export type StatusTone = "active" | "ending" | "expired" | "claimed"

export type WarrantyStatus = {
  tone: StatusTone
  /** Days from today to the last covered day: 0 = ends today, negative = expired. */
  daysLeft: number
  /** True while it belongs in the Active view: not expired and not closed by a claim. */
  active: boolean
  /** The chip: "Under warranty", "Ends in 12 days", "Ends today", "Expired", "Claim open", "Replaced"… */
  label: string
  /** The line under the name: "Until 14 Jan 2027 · 2 years left", "Expired 3 Mar 2026". */
  detail: string
}

/** The latest claim, if any (its outcome decides whether the purchase is "claimed"). */
export type StatusInput = { endsOn: string; latestOutcome: WarrantyClaimOutcome | null }

/** Outcomes that close the purchase: the shop took it back or gave a new one. */
export const CLOSING_OUTCOMES: readonly WarrantyClaimOutcome[] = ["replaced", "refunded"]

export const outcomeLabels: Record<WarrantyClaimOutcome, string> = {
  open: "Claim open",
  repaired: "Repaired",
  replaced: "Replaced",
  refunded: "Refunded",
  rejected: "Rejected",
}

/** "1 day" / "3 days". */
export const daysWord = (n: number) => (n === 1 ? "1 day" : `${n} days`)

/** What's left in words: "3 days", "5 months", "2 years 1 month". Rough on purpose (an average month). */
export function leftWords(days: number) {
  if (days < 45) return daysWord(days)
  const months = Math.round(days / 30.44)
  if (months < 24) return months === 1 ? "1 month" : `${months} months`
  const years = Math.floor(months / 12)
  const rest = months % 12
  return `${years} years${rest ? ` ${rest === 1 ? "1 month" : `${rest} months`}` : ""}`
}

export function warrantyStatus(item: StatusInput, today: string): WarrantyStatus {
  const daysLeft = daysBetween(today, item.endsOn)
  const date = formatDate(item.endsOn)
  const outcome = item.latestOutcome
  if (outcome === "open") {
    const until = daysLeft >= 0 ? `warranty until ${date}` : `warranty ended ${date}`
    return { tone: "claimed", daysLeft, active: true, label: outcomeLabels.open, detail: `Claim open · ${until}` }
  }
  if (outcome && CLOSING_OUTCOMES.includes(outcome)) {
    return { tone: "claimed", daysLeft, active: false, label: outcomeLabels[outcome], detail: `${outcomeLabels[outcome]} under warranty` }
  }
  if (daysLeft < 0) return { tone: "expired", daysLeft, active: false, label: "Expired", detail: `Expired ${date}` }
  if (daysLeft === 0) return { tone: "ending", daysLeft, active: true, label: "Ends today", detail: `Last day today · ${date}` }
  if (daysLeft <= ENDING_DAYS) {
    const label = daysLeft === 1 ? "Ends tomorrow" : `Ends in ${daysWord(daysLeft)}`
    return { tone: "ending", daysLeft, active: true, label, detail: `Until ${date} · ${daysWord(daysLeft)} left` }
  }
  return { tone: "active", daysLeft, active: true, label: "Under warranty", detail: `Until ${date} · ${leftWords(daysLeft)} left` }
}

/** Soonest end first; ties by name. */
export function byEnd<T extends { endsOn: string; name: string }>(a: T, b: T) {
  return a.endsOn.localeCompare(b.endsOn) || a.name.localeCompare(b.name)
}
