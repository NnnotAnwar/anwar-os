import type { ParcelStatus } from "../status"
import { clean, failure, isoDay, type Provider, type TrackEvent, type TrackResult } from "./types"

// Česká pošta (Balíkovna included): its public B2C tracking service on
// b2c.cpost.cz, the same rows its Track & Trace page shows. No key, no
// account. One GET per check:
//   https://b2c.cpost.cz/services/ParcelHistory/getDataAsJson?idParcel=<number>&language=en
// The answer is a one-item array: { id, attributes: { ulozeniDo (the last
// day to pick it up), … }, states: { state: [{ id (a state code), date
// (a day, no time), text, postoffice }] } }.

export const CESKA_POSTA_URL = "https://b2c.cpost.cz/services/ParcelHistory/getDataAsJson"

// State codes. Numeric ones are Česká pošta's ePOST codes; the dashed and P
// ones its tracking service's own (data received, sorting, Balíkovna steps).
const CODES: Record<string, ParcelStatus> = {
  "-M": "pending",
  "-L": "pending",
  "21": "in_transit",
  "01": "in_transit",
  A1: "in_transit",
  "-F": "in_transit",
  "-I": "in_transit",
  "-B": "in_transit",
  "-K": "in_transit",
  "-C": "in_transit",
  "75": "in_transit",
  C1: "in_transit",
  C5: "in_transit",
  D8: "in_transit",
  EZ: "in_transit",
  FB: "in_transit",
  F1: "in_transit",
  G1: "in_transit",
  "51": "in_transit",
  "8D": "in_transit",
  "8T": "in_transit",
  "8U": "in_transit",
  "8Z": "in_transit",
  "8O": "in_transit",
  "8Q": "in_transit",
  "53": "out_for_delivery",
  "81": "ready_for_pickup",
  "82": "ready_for_pickup",
  P2: "ready_for_pickup",
  Hz: "ready_for_pickup",
  G3: "ready_for_pickup",
  "91": "delivered",
  I1: "delivered",
  "9V": "returned",
  "95": "returned",
  "96": "returned",
  "97": "returned",
  "98": "returned",
  "9B": "returned",
  "9E": "returned",
  P3: "returned",
  "8E": "exception",
}
/** Codes that send it back: a "delivered" after one is the sender's. */
const RETURN_STARTS = new Set(["95", "96", "97", "98", "9B", "9E", "P3"])
/** A line pointing to the customer helpline, added to every answer: not an event. */
const INFO = "-1"
const NO_RECORD = "-3"
const WITHHELD = "-4"

type Row = { code: string; day: string; text: string; place: string; index: number }

function rowsOf(states: unknown): Row[] | null {
  if (!Array.isArray(states)) return null
  const rows: Row[] = []
  states.forEach((s, index) => {
    if (!s || typeof s !== "object") return
    const r = s as Record<string, unknown>
    const code = clean(r.id, 8)
    const day = isoDay(r.date)
    if (!code || !day) return
    rows.push({ code, day, text: clean(r.text, 300), place: clean(r.postoffice, 200), index })
  })
  return rows
}

/** Parses getDataAsJson's answer for `number`. Pure. */
export function parseCeskaPosta(json: unknown, number: string): TrackResult {
  const item = Array.isArray(json) && json.length === 1 ? (json[0] as Record<string, unknown> | null) : null
  if (!item || typeof item !== "object" || String(item.id ?? "").toUpperCase() !== number) {
    return failure("unavailable", "Česká pošta sent an answer that couldn't be read.")
  }
  const states = (item.states as { state?: unknown } | undefined)?.state
  const rows = rowsOf(states)?.filter((r) => r.code !== INFO)
  if (!rows) return failure("unavailable", "Česká pošta sent an answer that couldn't be read.")
  if (rows.length > 0 && rows.every((r) => r.code === NO_RECORD)) return failure("not_found", "Česká pošta doesn't know this number yet.")
  if (rows.some((r) => r.code === WITHHELD)) return failure("unavailable", "Česká pošta doesn't show this kind of item.")
  const real = rows.filter((r) => r.code !== NO_RECORD)
  if (!real.length) return failure("not_found", "Česká pošta doesn't know this number yet.")

  // Oldest first: by day, then as listed (a day's rows come oldest first).
  const ordered = [...real].sort((a, b) => a.day.localeCompare(b.day) || a.index - b.index)
  let returning = false
  let status: ParcelStatus = "pending"
  let statusText = ""
  let pickupPoint: string | null = null
  const events: TrackEvent[] = []
  for (const row of ordered) {
    if (RETURN_STARTS.has(row.code)) returning = true
    let meant = CODES[row.code] ?? null
    if (meant === "delivered" && returning) meant = "returned"
    if (meant) {
      status = meant
      statusText = row.text
      if (meant === "ready_for_pickup") pickupPoint = row.place || null
      else if (meant !== "delivered") pickupPoint = null
    }
    events.push({ day: row.day, time: null, status: meant, text: row.text || row.code, location: row.place })
  }
  if (status === "returned") pickupPoint = null
  const attributes = (item.attributes ?? {}) as Record<string, unknown>
  const until = isoDay(attributes.ulozeniDo)
  return {
    ok: true,
    status,
    statusText: statusText || events.at(-1)?.text || "",
    events: events.reverse(),
    pickupPoint,
    pickupUntil: status === "ready_for_pickup" ? until : null,
    expectedOn: isoDay(attributes.dorucovaniDate),
  }
}

export const ceskaPosta: Provider = {
  carrier: "ceska_posta",
  source: "Česká pošta's public tracking service",
  envKey: null,
  track: async (number, { fetch, timeoutMs }) => {
    const url = new URL(CESKA_POSTA_URL)
    url.search = new URLSearchParams({ idParcel: number, language: "en" }).toString()
    let res: Response
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } })
    } catch {
      return failure("unavailable", "Česká pošta didn't answer. It's checked again later.")
    }
    if (res.status === 429) return failure("rate_limited", "Česká pošta asked to slow down. It's checked again later.")
    if (!res.ok) return failure("unavailable", `Česká pošta answered ${res.status}. It's checked again later.`)
    try {
      return parseCeskaPosta(await res.json(), number)
    } catch {
      return failure("unavailable", "Česká pošta sent an answer that couldn't be read.")
    }
  },
}
