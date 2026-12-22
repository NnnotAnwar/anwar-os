// Finding the tracking number in what the owner sends osbot: "/parcel Z 123
// 4567 890 Headphones", or a forwarded shipping email or SMS ("Vaše zásilka
// DR1234567890C je připravena…", a tracking link). Pure.
import { detectCarrier, normalizeNumber, type ParcelCarrier } from "./carriers"

/**
 * What osbot looks for before it offers "📦 Parcel" under a message (sent to
 * the bot with the capture targets; it matches case-insensitively). Kept to
 * syntax JavaScript and Python read the same way.
 */
export const TRACKING_HINT = String.raw`\bZ[ -]?\d{3}[ -]?\d{4}[ -]?\d{3}\b|\b[A-Z]{2}\d{9,10}[A-Z]{1,2}\b|\bJJD\d{10,22}\b|\b\d{10,20}\b`

const PATTERNS: RegExp[] = [
  /\bZ[ -]?\d{3}[ -]?\d{4}[ -]?\d{3}\b/gi,
  /\b[A-Z]{2}\d{10}[A-Z]\b/gi,
  /\b[A-Z]{2}\d{9}[A-Z]{2}\b/gi,
  /\b(?:JJD|JVGL)\d{10,22}\b/gi,
]
const DIGITS = /\b\d{10,20}\b/g
/** Query parameters carriers' tracking links put the number in. */
const URL_PARAMS = /[?&](?:id|parcelNumbers|parcelNumber|shipmentId|match|tracking-id|trackingNumber|piececode)=([A-Za-z0-9 %-]{4,60})/gi
const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/gi

const HINTS: [RegExp, ParcelCarrier][] = [
  [/z[áa]silkovn|packeta|z-?box/i, "packeta"],
  [/[čc]esk[áa] po[šs]ta|bal[íi]kovn|postaonline|cpost\.cz/i, "ceska_posta"],
  [/\bppl\b|ppl\.cz/i, "ppl"],
  [/\bdpd\b|dpd\.(?:cz|de|com)/i, "dpd"],
  [/\bgls\b|gls-group/i, "gls"],
  [/\bdhl\b/i, "dhl"],
]

/** The carrier the text names (a word or a tracking link's host), if exactly one. */
export function carrierHint(text: string): ParcelCarrier | null {
  const found = HINTS.filter(([re]) => re.test(text)).map(([, c]) => c)
  return found.length === 1 ? found[0]! : null
}

export type Extracted = {
  number: string
  carrier: ParcelCarrier | null
  /** False when the carrier is a guess (or unknown): the owner may want to check it. */
  sure: boolean
  /** The text the number was found as, so it can be cut out for a label. */
  raw: string
}

/** Lengths each carrier's bare-digit numbers come in, to pick among long numbers. */
const DIGIT_LENGTHS: Partial<Record<ParcelCarrier, number[]>> = {
  packeta: [10],
  ppl: [11],
  gls: [11, 12],
  dpd: [14],
  dhl: [10, 12, 20],
}

/** The tracking number in `text` and its carrier, or null when there's none. */
export function extractTracking(text: string): Extracted | null {
  const hint = carrierHint(text)
  const candidates: { raw: string; at: number }[] = []
  for (const url of text.matchAll(URL_IN_TEXT)) {
    for (const m of url[0].matchAll(URL_PARAMS)) candidates.push({ raw: decodeURIComponent(m[1]!), at: url.index! })
  }
  for (const re of PATTERNS) for (const m of text.matchAll(re)) candidates.push({ raw: m[0], at: m.index! })
  // A number recognised by its shape wins, earliest first.
  const known = candidates
    .map((c) => ({ ...c, number: normalizeNumber(c.raw) }))
    .map((c) => ({ ...c, detected: detectCarrier(c.number) }))
    .filter((c) => c.detected)
    .sort((a, b) => Number(b.detected!.sure) - Number(a.detected!.sure) || a.at - b.at)
  const best = known[0]
  if (best) {
    const carrier = hint && !best.detected!.sure ? hint : best.detected!.carrier
    return { number: best.number, carrier, sure: best.detected!.sure || carrier === hint, raw: best.raw }
  }
  // Bare digits: with a carrier named in the text, the first of a length it uses.
  const digits = [...text.matchAll(DIGITS)].map((m) => m[0])
  const fromUrl = candidates.map((c) => normalizeNumber(c.raw)).filter((n) => /^\d{10,20}$/.test(n))
  const pool = [...fromUrl, ...digits]
  if (!pool.length) return null
  if (hint) {
    const fitting = pool.find((n) => DIGIT_LENGTHS[hint]?.includes(n.length)) ?? pool[0]!
    const raw = digits.find((d) => d === fitting) ?? fitting
    // Packeta's bare packet id is the barcode without its Z.
    const number = hint === "packeta" && /^\d{10}$/.test(fitting) ? `Z${fitting}` : fitting
    return { number, carrier: hint, sure: true, raw }
  }
  return { number: pool[0]!, carrier: null, sure: false, raw: pool[0]! }
}

/**
 * A label from what's left of a short message once the number (and any link)
 * is cut out: "/parcel Z1234567890 New headphones" → "New headphones". A long
 * forwarded email gives none: its first line is rarely the thing inside.
 */
export function labelFrom(text: string, raw: string) {
  const rest = text.replace(raw, " ").replace(URL_IN_TEXT, " ").replace(/\s+/g, " ").trim()
  if (!rest || text.trim().includes("\n") || rest.length > 80) return ""
  return rest.replace(/^[-–—:·,]+\s*/, "")
}
