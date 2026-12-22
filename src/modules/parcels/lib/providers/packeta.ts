import type { ParcelStatus } from "../status"
import { clean, failure, isoDay, wallClock, type Provider, type TrackEvent, type TrackResult } from "./types"

// Zásilkovna / Packeta: its official API (docs.packeta.com), REST/XML, with
// the API password from client.packeta.com (PACKETA_API_PASSWORD). Two calls
// per check, both POST https://www.zasilkovna.cz/api/rest with an XML body:
//   packetTracking(apiPassword, packetId) → every status record
//   packetStatus(apiPassword, packetId)   → the current one, with storedUntil
// The packet id is the barcode without its "Z".
//
// Packeta's API password belongs to a Packeta (sender) account, and its docs
// don't say whether it shows packets other senders created. A packet it
// doesn't show comes back as PacketIdFault: the parcel then says so and stays
// usable by hand (the tracking link, Arrived / Picked up).

export const PACKETA_URL = "https://www.zasilkovna.cz/api/rest"

// Packeta's status codes (docs.packeta.com/docs/packet-tracking/status-codes).
const CODES: Record<number, ParcelStatus> = {
  1: "pending",
  2: "in_transit",
  3: "in_transit",
  4: "in_transit",
  5: "ready_for_pickup",
  6: "in_transit",
  7: "delivered",
  9: "returned",
  10: "returned",
  11: "exception",
  12: "in_transit",
  14: "in_transit",
  15: "in_transit",
  16: "exception",
  17: "returned",
  18: "returned",
  19: "returned",
  20: "returned",
  21: "returned",
  22: "returned",
  23: "exception",
  24: "exception",
  25: "out_for_delivery",
  26: "exception",
  27: "in_transit",
  28: "in_transit",
  29: "in_transit",
  30: "in_transit",
  31: "in_transit",
  32: "in_transit",
  33: "in_transit",
}

const decode = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&")

/** The text of the first <name> element in `xml` (flat elements only), or null. */
function tag(xml: string, name: string): string | null {
  const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(xml)
  return m ? decode(m[1]!.trim()) : null
}

function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "g"))].map((m) => m[1]!)
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

export function packetRequest(method: "packetTracking" | "packetStatus", password: string, packetId: string) {
  return `<${method}><apiPassword>${escape(password)}</apiPassword><packetId>${escape(packetId)}</packetId></${method}>`
}

type Envelope = { ok: true; result: string } | { ok: false; fault: string; message: string }

function envelope(xml: string): Envelope | null {
  const status = tag(xml, "status")
  if (status === "ok") return { ok: true, result: /<result(?:\s[^>]*)?>([\s\S]*)<\/result>/.exec(xml)?.[1] ?? "" }
  if (status === "fault") return { ok: false, fault: tag(xml, "fault") ?? "", message: tag(xml, "string") ?? "" }
  return null
}

function faultResult(fault: string) {
  if (fault === "IncorrectApiPasswordFault") return failure("rejected", "Packeta refused the API password (PACKETA_API_PASSWORD).")
  if (fault === "PacketIdFault" || fault === "PacketIdsFault") {
    return failure("not_found", "Packeta's API doesn't show this packet (yet). Its API only shows packets your Packeta account can see.")
  }
  return failure("unavailable", `Packeta answered ${fault || "with an error"}.`)
}

function recordOf(xml: string): TrackEvent & { code: number } {
  const when = wallClock(tag(xml, "dateTime")) ?? { day: "1970-01-01", time: null }
  const code = Number(tag(xml, "statusCode"))
  const text = clean(tag(xml, "statusText"), 300) || clean(tag(xml, "codeText"), 300) || `Status ${code}`
  return { ...when, code, status: CODES[code] ?? null, text, location: "" }
}

/** Parses packetTracking's and packetStatus's answers. Pure. */
export function parsePacketa(trackingXml: string, statusXml: string): TrackResult {
  const tracking = envelope(trackingXml)
  const current = envelope(statusXml)
  if (!tracking || !current) return failure("unavailable", "Packeta sent an answer that couldn't be read.")
  if (!current.ok) return faultResult(current.fault)
  if (!tracking.ok) return faultResult(tracking.fault)

  const now = recordOf(current.result)
  // Packeta lists them oldest first; newest first here.
  const records = blocks(tracking.result, "record").map(recordOf)
  records.sort((a, b) => `${b.day}T${b.time ?? ""}`.localeCompare(`${a.day}T${a.time ?? ""}`))
  const returning = tag(current.result, "isReturning") === "true"
  let status: ParcelStatus = CODES[now.code] ?? records.find((r) => r.status)?.status ?? "pending"
  if (returning && status !== "returned") status = "returned"
  const events: TrackEvent[] = (records.length ? records : [now]).map((r) => ({ day: r.day, time: r.time, status: r.status, text: r.text, location: r.location }))
  const storedUntil = isoDay(tag(current.result, "storedUntil"))
  return {
    ok: true,
    status,
    statusText: now.text,
    events,
    pickupPoint: null,
    pickupUntil: status === "ready_for_pickup" ? storedUntil : null,
    expectedOn: null,
  }
}

export const packeta: Provider = {
  carrier: "packeta",
  source: "Packeta's API",
  envKey: "PACKETA_API_PASSWORD",
  track: async (number, { env, fetch, timeoutMs }) => {
    const password = env.PACKETA_API_PASSWORD?.trim()
    if (!password) return failure("rejected", "Set PACKETA_API_PASSWORD to track Zásilkovna parcels.")
    const packetId = number.replace(/^Z/, "")
    if (!/^\d{10}$/.test(packetId)) return failure("not_found", "That isn't a Zásilkovna number (Z and ten digits).")
    const call = async (method: "packetTracking" | "packetStatus") => {
      const res = await fetch(PACKETA_URL, {
        method: "POST",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/xml", accept: "application/xml" },
        body: packetRequest(method, password, packetId),
      })
      if (!res.ok) throw new Error(String(res.status))
      return res.text()
    }
    try {
      const [trackingXml, statusXml] = await Promise.all([call("packetTracking"), call("packetStatus")])
      return parsePacketa(trackingXml, statusXml)
    } catch {
      return failure("unavailable", "Packeta didn't answer. It's checked again later.")
    }
  },
}
