// Which addresses the server may fetch a subscribed feed from: the public
// internet only. A feed URL is typed by the owner, but a server that fetches
// any URL can be pointed at itself (localhost, the Docker network, the cloud
// metadata service) to read what only it can reach (SSRF). Checked on the
// address the connection actually goes to, so DNS can't sneak a private one in.
import { isIP } from "node:net"

function v4(ip: string): number[] | null {
  const parts = ip.split(".").map(Number)
  return parts.length === 4 && parts.every((p) => Number.isInteger(p) && p >= 0 && p <= 255) ? parts : null
}

function privateV4([a, b, c]: number[]): boolean {
  return (
    a === 0 || // "this" network
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF, TEST-NET-1
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) ||
    a! >= 224 // multicast, reserved, broadcast
  )
}

/** True for an address on the public internet; false for loopback, private, link-local, reserved, or not an IP. */
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip)
  if (kind === 4) {
    const parts = v4(ip)
    return parts !== null && !privateV4(parts)
  }
  if (kind !== 6) return false
  const lower = ip.toLowerCase()
  // IPv4-mapped (::ffff:10.0.0.1) and the like: judge the IPv4 inside.
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return isPublicAddress(mapped[1]!)
  if (lower === "::" || lower === "::1") return false
  const first = parseInt(lower.split(":")[0] || "0", 16)
  if ((first & 0xfe00) === 0xfc00) return false // fc00::/7 unique local
  if ((first & 0xffc0) === 0xfe80) return false // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return false // multicast
  if (lower.startsWith("64:ff9b:") || lower.startsWith("2001:db8:") || lower.startsWith("100::")) return false
  return true
}

/**
 * A feed URL as typed (https:// or webcal://) made fetchable, or an error
 * message. Only https, no credentials in it, a real host name, port 443.
 */
export function normalizeFeedUrl(input: string): { url: string } | { error: string } {
  const raw = input.trim().replace(/^webcals?:\/\//i, "https://")
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { error: "That isn't a link. Paste the calendar's ICS address (https:// or webcal://)." }
  }
  if (url.protocol !== "https:") return { error: "Use the https:// (or webcal://) address of the calendar." }
  if (url.username || url.password) return { error: "The link can't contain a user name or password." }
  if (url.port && url.port !== "443") return { error: "Only standard https addresses work." }
  if (isIP(url.hostname.replace(/^\[|\]$/g, "")) || !url.hostname.includes(".")) {
    return { error: "Use the calendar's public web address, not an IP or a local name." }
  }
  url.hash = ""
  return { url: url.toString() }
}

/** The link as shown back: host and path start, never the token in the query. */
export function maskFeedUrl(url: string): string {
  try {
    const u = new URL(url)
    const path = u.pathname.length > 24 ? `${u.pathname.slice(0, 24)}…` : u.pathname
    return `${u.host}${path}${u.search ? "?…" : ""}`
  } catch {
    return "…"
  }
}
