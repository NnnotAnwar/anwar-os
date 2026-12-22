// The documents check: are the ID documents a trip needs valid long enough?
// A document's expiry date is its last valid day. Every document has to cover
// the whole trip; a passport or ID card also has to stay valid for the trip's
// rule after the return (default 6 months, what many countries ask for at the
// border). Only upcoming and current trips are checked: once a trip is over
// its documents are just listed. Only names, kinds and dates are used: never
// document numbers.
// Pure; client-safe.
import type { DocumentKind } from "@/db/schema/documents"
import { addMonthsIso, daysBetween, formatDate } from "./dates"

/** Kinds the "valid N months after return" rule applies to. */
export const VALIDITY_KINDS: readonly DocumentKind[] = ["passport", "id_card"]
export const DEFAULT_VALIDITY_MONTHS = 6
export const MAX_VALIDITY_MONTHS = 24

export type CheckTone = "ok" | "warn" | "bad"

export type CheckedDocument = {
  id: string
  name: string
  kind: DocumentKind
  expiresOn: string
  tone: CheckTone
  /** One line, e.g. "Expires 3 months after you return: the rule is 6." */
  message: string
}

export type DocumentsCheck = {
  /** The worst tone of all, "ok" when nothing is picked. */
  tone: CheckTone
  documents: CheckedDocument[]
  /** The date a passport or ID card must still be valid on (return + the rule). */
  validUntil: string
  months: number
}

/** Whole months from `from` to `to` (0 when `to` is less than a month later or earlier). */
export function monthsBetween(from: string, to: string) {
  if (to <= from) return 0
  let months = 0
  while (addMonthsIso(from, months + 1) <= to) months++
  return months
}

/** "3 months", "1 month", "12 days", "1 day". */
function afterReturn(endsOn: string, expiresOn: string) {
  const months = monthsBetween(endsOn, expiresOn)
  if (months > 0) return `${months} ${months === 1 ? "month" : "months"}`
  const days = daysBetween(endsOn, expiresOn)
  return `${days} ${days === 1 ? "day" : "days"}`
}

export function checkDocument(
  doc: { id: string; name: string; kind: DocumentKind; expiresOn: string },
  trip: { startsOn: string; endsOn: string; validityMonths: number },
  today: string,
): CheckedDocument {
  const base = {
    id: doc.id,
    name: doc.name,
    kind: doc.kind,
    expiresOn: doc.expiresOn,
  }
  // A past trip needs nothing more: its documents are only listed.
  if (trip.endsOn < today) {
    return {
      ...base,
      tone: "ok",
      message: `${doc.expiresOn < today ? "Expired on" : "Valid until"} ${formatDate(doc.expiresOn)}.`,
    }
  }
  if (doc.expiresOn < today)
    return {
      ...base,
      tone: "bad",
      message: `Expired on ${formatDate(doc.expiresOn)}. Renew it before the trip.`,
    }
  if (doc.expiresOn < trip.startsOn) {
    return {
      ...base,
      tone: "bad",
      message: `Expires on ${formatDate(doc.expiresOn)}, before you leave.`,
    }
  }
  if (doc.expiresOn < trip.endsOn) {
    return {
      ...base,
      tone: "bad",
      message: `Runs out during the trip, on ${formatDate(doc.expiresOn)}.`,
    }
  }
  const ruled = VALIDITY_KINDS.includes(doc.kind) && trip.validityMonths > 0
  if (ruled && doc.expiresOn < addMonthsIso(trip.endsOn, trip.validityMonths)) {
    const left = doc.expiresOn === trip.endsOn ? "on the day you return" : `${afterReturn(trip.endsOn, doc.expiresOn)} after you return`
    const rule = `${trip.validityMonths} ${trip.validityMonths === 1 ? "month" : "months"}`
    return {
      ...base,
      tone: "warn",
      message: `Expires ${left}: the rule is ${rule}. Check the entry rules or renew it.`,
    }
  }
  return {
    ...base,
    tone: "ok",
    message: `Valid until ${formatDate(doc.expiresOn)}.`,
  }
}

const RANK: Record<CheckTone, number> = { ok: 0, warn: 1, bad: 2 }

export function checkDocuments(
  docs: { id: string; name: string; kind: DocumentKind; expiresOn: string }[],
  trip: { startsOn: string; endsOn: string; validityMonths: number },
  today: string,
): DocumentsCheck {
  const documents = docs.map((doc) => checkDocument(doc, trip, today)).sort((a, b) => RANK[b.tone] - RANK[a.tone] || a.name.localeCompare(b.name))
  const tone = documents.reduce<CheckTone>((worst, d) => (RANK[d.tone] > RANK[worst] ? d.tone : worst), "ok")
  return {
    tone,
    documents,
    validUntil: addMonthsIso(trip.endsOn, trip.validityMonths),
    months: trip.validityMonths,
  }
}
