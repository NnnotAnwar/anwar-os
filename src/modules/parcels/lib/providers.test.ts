import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ceskaPosta, CESKA_POSTA_URL, parseCeskaPosta } from "./providers/ceska-posta"
import { dhl, DHL_URL, parseDhl } from "./providers/dhl"
import { manualReason, providerFor } from "./providers"
import { packeta, PACKETA_URL, packetRequest, parsePacketa } from "./providers/packeta"
import type { ProviderContext } from "./providers/types"

// Every carrier answer here is a fixture: no test talks to a carrier.
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")
const json = (name: string) => JSON.parse(fixture(name)) as unknown

// Fake credentials, built from parts so nothing here looks like a real one.
const FAKE_PASSWORD = ["test", "packeta", "0000"].join("-")
const FAKE_KEY = ["test", "dhl", "key"].join("-")

function ctx(fetch: (url: string | URL, init?: RequestInit) => Promise<Response>, env: Record<string, string> = {}): ProviderContext {
  return { env, fetch: fetch as typeof globalThis.fetch, timeoutMs: 1000 }
}

const respond = (body: string, status = 200) => new Response(body, { status })

afterEach(() => vi.restoreAllMocks())

describe("Česká pošta", () => {
  it("reads a parcel waiting at a Balíkovna point: status, point, deadline and history", () => {
    const result = parseCeskaPosta(json("ceska-posta-ready.json"), "DR1234567890C")
    expect(result).toMatchObject({
      ok: true,
      status: "ready_for_pickup",
      statusText: "The consignment is ready for collection.",
      pickupPoint: "Balíkovna Praha 5, Anděl",
      pickupUntil: "2026-12-28",
    })
    if (!result.ok) throw new Error("expected ok")
    // Newest first, the helpline row dropped, the e-mail notice kept without a status.
    expect(result.events.map((e) => [e.day, e.status])).toEqual([
      ["2026-12-21", null],
      ["2026-12-21", "ready_for_pickup"],
      ["2026-12-20", "in_transit"],
      ["2026-12-20", "in_transit"],
      ["2026-12-19", "pending"],
    ])
    expect(result.events.every((e) => e.time === null)).toBe(true)
  })

  it("keeps the post office it was collected from once delivered, without a deadline", () => {
    const result = parseCeskaPosta(json("ceska-posta-delivered.json"), "RR123456785CZ")
    expect(result).toMatchObject({ ok: true, status: "delivered", pickupPoint: "Praha 1", pickupUntil: null })
  })

  it("says not found for a number it has no record of, and refuses an answer for another number", () => {
    expect(parseCeskaPosta(json("ceska-posta-not-found.json"), "DR0000000000X")).toMatchObject({ ok: false, reason: "not_found" })
    expect(parseCeskaPosta(json("ceska-posta-ready.json"), "DR9999999999C")).toMatchObject({ ok: false, reason: "unavailable" })
    expect(parseCeskaPosta({ ident: "error" }, "DR1234567890C")).toMatchObject({ ok: false, reason: "unavailable" })
  })

  it("asks the public service with one GET, no key", async () => {
    const fetch = vi.fn(async () => respond(fixture("ceska-posta-ready.json")))
    const result = await ceskaPosta.track("DR1234567890C", ctx(fetch))
    expect(result.ok).toBe(true)
    const url = new URL(String((fetch.mock.calls[0] as unknown[])[0]))
    expect(`${url.origin}${url.pathname}`).toBe(CESKA_POSTA_URL)
    expect(url.searchParams.get("idParcel")).toBe("DR1234567890C")
    expect(url.searchParams.get("language")).toBe("en")
  })

  it("turns a timeout, an HTTP error or a 429 into a failure, never a throw", async () => {
    await expect(ceskaPosta.track("DR1234567890C", ctx(async () => Promise.reject(new Error("timeout"))))).resolves.toMatchObject({ reason: "unavailable" })
    await expect(ceskaPosta.track("DR1234567890C", ctx(async () => respond("down", 503)))).resolves.toMatchObject({ reason: "unavailable" })
    await expect(ceskaPosta.track("DR1234567890C", ctx(async () => respond("slow", 429)))).resolves.toMatchObject({ reason: "rate_limited" })
    await expect(ceskaPosta.track("DR1234567890C", ctx(async () => respond("<html>")))).resolves.toMatchObject({ reason: "unavailable" })
  })
})

describe("Packeta", () => {
  it("reads packetTracking and packetStatus: ready for pickup until storedUntil", () => {
    const result = parsePacketa(fixture("packeta-tracking.xml"), fixture("packeta-status.xml"))
    expect(result).toMatchObject({
      ok: true,
      status: "ready_for_pickup",
      statusText: "The parcel is ready for pickup at Z-BOX Praha 5, Anděl & co.",
      pickupUntil: "2026-12-28",
    })
    if (!result.ok) throw new Error("expected ok")
    expect(result.events.map((e) => [e.day, e.time, e.status])).toEqual([
      ["2026-12-21", "08:05", "ready_for_pickup"],
      ["2026-12-20", "16:40", "in_transit"],
      ["2026-12-19", "09:12", "pending"],
    ])
  })

  it("says the packet isn't visible on PacketIdFault, and the password is wrong on its fault", () => {
    expect(parsePacketa(fixture("packeta-fault.xml"), fixture("packeta-fault.xml"))).toMatchObject({ ok: false, reason: "not_found" })
    const wrong = fixture("packeta-fault.xml").replace("PacketIdFault", "IncorrectApiPasswordFault")
    expect(parsePacketa(wrong, wrong)).toMatchObject({ ok: false, reason: "rejected" })
    expect(parsePacketa("<html/>", "<html/>")).toMatchObject({ ok: false, reason: "unavailable" })
  })

  it("marks a returning packet as returned", () => {
    const status = fixture("packeta-status.xml").replace("<isReturning>false", "<isReturning>true")
    expect(parsePacketa(fixture("packeta-tracking.xml"), status)).toMatchObject({ ok: true, status: "returned", pickupUntil: null })
  })

  it("posts both calls with the packet id (no Z) and the escaped password", async () => {
    const bodies: string[] = []
    const fetch = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      bodies.push(String(init?.body))
      return respond(String(init?.body).startsWith("<packetTracking>") ? fixture("packeta-tracking.xml") : fixture("packeta-status.xml"))
    })
    const result = await packeta.track("Z1234567890", ctx(fetch, { PACKETA_API_PASSWORD: FAKE_PASSWORD }))
    expect(result).toMatchObject({ ok: true, status: "ready_for_pickup" })
    expect(fetch.mock.calls.every((c) => String(c[0]) === PACKETA_URL)).toBe(true)
    expect(bodies.sort()).toEqual([packetRequest("packetStatus", FAKE_PASSWORD, "1234567890"), packetRequest("packetTracking", FAKE_PASSWORD, "1234567890")])
    expect(packetRequest("packetStatus", "a<b&c", "1")).toContain("<apiPassword>a&lt;b&amp;c</apiPassword>")
  })

  it("never calls without a password", async () => {
    const fetch = vi.fn()
    await expect(packeta.track("Z1234567890", ctx(fetch))).resolves.toMatchObject({ ok: false, reason: "rejected" })
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe("DHL", () => {
  it("reads the Unified API: out for delivery, events newest first, the expected day", () => {
    const result = parseDhl(json("dhl-transit.json"))
    expect(result).toMatchObject({ ok: true, status: "out_for_delivery", statusText: "The shipment is out for delivery.", expectedOn: "2026-12-21" })
    if (!result.ok) throw new Error("expected ok")
    expect(result.events.map((e) => [e.day, e.time, e.location])).toEqual([
      ["2026-12-21", "10:15", "Praha"],
      ["2026-12-20", "07:30", "Praha"],
      ["2026-12-19", "18:02", "Leipzig"],
    ])
  })

  it("orders events by the real moment across time zones, keeping each one's local time", () => {
    const result = parseDhl({
      shipments: [
        {
          status: { statusCode: "transit", description: "Arrived in New York" },
          events: [
            { timestamp: "2026-12-19T18:00:00+01:00", description: "Picked up", location: { address: { addressLocality: "Leipzig" } } },
            { timestamp: "2026-12-20T01:00:00+01:00", description: "Departed Leipzig", location: { address: { addressLocality: "Leipzig" } } },
            // 03:00 UTC on the 20th: after leaving Leipzig, though its local clock says the 19th.
            { timestamp: "2026-12-19T22:00:00-05:00", description: "Arrived in New York", location: { address: { addressLocality: "New York" } } },
          ],
        },
      ],
    })
    if (!result.ok) throw new Error("expected ok")
    expect(result.events.map((e) => [e.day, e.time, e.text])).toEqual([
      ["2026-12-19", "22:00", "Arrived in New York"],
      ["2026-12-20", "01:00", "Departed Leipzig"],
      ["2026-12-19", "18:00", "Picked up"],
    ])
  })

  it("maps delivered, failures, pick-up and returns", () => {
    const with_ = (status: object) => parseDhl({ shipments: [{ status: { timestamp: "2026-12-21T10:00:00Z", ...status } }] })
    expect(with_({ statusCode: "delivered", description: "Delivered" })).toMatchObject({ status: "delivered" })
    expect(with_({ statusCode: "failure", description: "Delivery failed" })).toMatchObject({ status: "exception" })
    expect(with_({ statusCode: "transit", description: "The shipment is ready for pick-up at the Packstation" })).toMatchObject({ status: "ready_for_pickup" })
    expect(with_({ statusCode: "delivered", description: "Returned to sender" })).toMatchObject({ status: "returned" })
    expect(parseDhl({ shipments: [] })).toMatchObject({ ok: false, reason: "not_found" })
  })

  it("sends the key as DHL-API-Key and maps 404, 401 and 429", async () => {
    const fetch = vi.fn(async () => respond(fixture("dhl-transit.json")))
    await dhl.track("JJD000390007827353531", ctx(fetch, { DHL_API_KEY: FAKE_KEY }))
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit]
    expect(`${url.origin}${url.pathname}`).toBe(DHL_URL)
    expect(url.searchParams.get("trackingNumber")).toBe("JJD000390007827353531")
    expect((init.headers as Record<string, string>)["DHL-API-Key"]).toBe(FAKE_KEY)
    const status = (code: number) => dhl.track("X1", ctx(async () => respond("{}", code), { DHL_API_KEY: FAKE_KEY }))
    await expect(status(404)).resolves.toMatchObject({ reason: "not_found" })
    await expect(status(401)).resolves.toMatchObject({ reason: "rejected" })
    await expect(status(429)).resolves.toMatchObject({ reason: "rate_limited" })
  })
})

describe("providerFor", () => {
  it("tracks Česká pošta without a key, Packeta and DHL only with theirs, the rest by hand", () => {
    expect(providerFor("ceska_posta", {})?.carrier).toBe("ceska_posta")
    expect(providerFor("packeta", {})).toBeNull()
    expect(providerFor("packeta", { PACKETA_API_PASSWORD: FAKE_PASSWORD })?.carrier).toBe("packeta")
    expect(providerFor("dhl", { DHL_API_KEY: " " })).toBeNull()
    expect(providerFor("dhl", { DHL_API_KEY: FAKE_KEY })?.carrier).toBe("dhl")
    for (const c of ["ppl", "dpd", "gls", "other"] as const) expect(providerFor(c, { PACKETA_API_PASSWORD: "x", DHL_API_KEY: "x" })).toBeNull()
    expect(manualReason("packeta")).toContain("PACKETA_API_PASSWORD")
    expect(manualReason("ppl")).toContain("no public tracking API")
  })
})
