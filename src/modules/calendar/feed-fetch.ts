import "server-only"
import { lookup as dnsLookup, type LookupAddress } from "node:dns"
import https from "node:https"
import { isPublicAddress, normalizeFeedUrl } from "./lib/net"

// Fetching a subscribed calendar's ICS feed (subscriptions.ts): https only,
// public addresses only (checked in the DNS lookup the socket itself uses, so
// a name can't resolve to a private address between check and connect), at
// most MAX_BYTES, within TIMEOUT_MS, a few redirects (each one checked again),
// with the last ETag so an unchanged feed is a cheap 304.

const MAX_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 10_000
/** A whole request, however slowly the server trickles: the socket timeout alone resets on every byte. */
const DEADLINE_MS = 20_000
const MAX_REDIRECTS = 3

/** A message the owner can act on (a bad link, a feed that isn't a calendar). */
export class SubscriptionError extends Error {}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void

/** DNS lookup that only ever hands the socket public addresses. */
export function publicLookup(hostname: string, options: { all?: boolean; family?: number }, callback: LookupCallback) {
  dnsLookup(hostname, { all: true, family: options.family ?? 0 }, (err, addresses) => {
    if (err) return callback(err, [])
    const allowed = addresses.filter((a) => isPublicAddress(a.address))
    if (!allowed.length) return callback(Object.assign(new Error("private address"), { code: "EPRIVATE" }), [])
    if (options.all) return callback(null, allowed)
    callback(null, allowed[0]!.address, allowed[0]!.family)
  })
}

type Fetched = { status: 304 } | { status: 200; text: string; etag: string | null }

function request(url: string, etag: string | null, deadlineMs: number): Promise<{ status: number; location: string | null; etag: string | null; text: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(
      url,
      {
        method: "GET",
        lookup: publicLookup as never,
        timeout: TIMEOUT_MS,
        headers: {
          "User-Agent": "anwar.os calendar subscription",
          Accept: "text/calendar, text/plain;q=0.8, */*;q=0.5",
          ...(etag ? { "If-None-Match": etag } : {}),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0
        const location = typeof res.headers.location === "string" ? res.headers.location : null
        const tag = typeof res.headers.etag === "string" ? res.headers.etag : null
        if (status !== 200) {
          res.resume()
          return resolve({ status, location, etag: tag, text: "" })
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on("data", (chunk: Buffer) => {
          size += chunk.length
          if (size > MAX_BYTES) {
            req.destroy(new SubscriptionError("The calendar is too big to import (over 3 MB)."))
            return
          }
          chunks.push(chunk)
        })
        res.on("end", () => resolve({ status, location, etag: tag, text: Buffer.concat(chunks).toString("utf8") }))
        res.on("error", reject)
      },
    )
    const tooSlow = () => req.destroy(new SubscriptionError("The calendar server didn't answer in time."))
    const deadline = setTimeout(tooSlow, deadlineMs)
    req.on("timeout", tooSlow)
    req.on("error", (error) => {
      clearTimeout(deadline)
      reject(error)
    })
    req.on("close", () => clearTimeout(deadline))
    req.end()
  })
}

/** GET the feed (following a few https redirects, each one checked again). */
export async function fetchFeed(url: string, etag: string | null, deadlineMs = DEADLINE_MS): Promise<Fetched> {
  let current = url
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res
    try {
      res = await request(current, etag, deadlineMs)
    } catch (error) {
      if (error instanceof SubscriptionError) throw error
      const code = (error as { code?: string }).code
      if (code === "EPRIVATE") throw new SubscriptionError("That address points inside a private network, so it can't be used.")
      if (code === "ENOTFOUND") throw new SubscriptionError("That calendar server doesn't exist. Check the link.")
      throw new SubscriptionError("The calendar couldn't be reached. Try again later.")
    }
    if (res.status === 304) return { status: 304 }
    if (res.status === 200) {
      if (!/BEGIN:VCALENDAR/i.test(res.text.slice(0, 2000))) throw new SubscriptionError("That address doesn't return a calendar (ICS).")
      return { status: 200, text: res.text, etag: res.etag }
    }
    if (res.status >= 300 && res.status < 400 && res.location) {
      const next = normalizeFeedUrl(new URL(res.location, current).toString())
      if ("error" in next) throw new SubscriptionError("The calendar link redirects somewhere that can't be used.")
      current = next.url
      continue
    }
    if (res.status === 404 || res.status === 410 || res.status === 401 || res.status === 403) {
      throw new SubscriptionError(`The calendar link doesn't work any more (${res.status}). Copy a fresh one from the app it comes from.`)
    }
    throw new SubscriptionError(`The calendar server answered ${res.status}. It'll be tried again later.`)
  }
  throw new SubscriptionError("The calendar link redirects too many times.")
}
