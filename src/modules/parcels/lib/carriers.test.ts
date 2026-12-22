import { describe, expect, it } from "vitest"
import { detectCarrier, formatNumber, isS10, normalizeNumber, trackingUrl } from "./carriers"
import { carrierHint, extractTracking, labelFrom, TRACKING_HINT } from "./extract"
import { nextCheck } from "./status"

describe("carriers", () => {
  it("normalises what people paste", () => {
    expect(normalizeNumber("z 123 4567 890")).toBe("Z1234567890")
    expect(normalizeNumber(" dr-1234.567890c ")).toBe("DR1234567890C")
    expect(formatNumber("packeta", "Z1234567890")).toBe("Z 123 4567 890")
    expect(formatNumber("dhl", "Z1234567890")).toBe("Z1234567890")
  })

  it("checks S10 check digits", () => {
    expect(isS10("RR123456785CZ")).toBe(true)
    expect(isS10("RR123456784CZ")).toBe(false)
    expect(isS10("DR1234567890C")).toBe(false)
  })

  it("detects carriers only where the shape is reliable", () => {
    expect(detectCarrier("Z1234567890")).toEqual({ carrier: "packeta", sure: true })
    expect(detectCarrier("DR1234567890C")).toEqual({ carrier: "ceska_posta", sure: true })
    expect(detectCarrier("RR123456785CZ")).toEqual({ carrier: "ceska_posta", sure: true })
    // Post from abroad: Česká pošta delivers it, but say it's a guess.
    expect(detectCarrier("LX123456785CN")).toEqual({ carrier: "ceska_posta", sure: false })
    expect(detectCarrier("JJD000390007827353531")).toEqual({ carrier: "dhl", sure: true })
    expect(detectCarrier("12345678901234")).toEqual({ carrier: "dpd", sure: false })
    // 10–12 bare digits: PPL, GLS, DHL Express and Packeta all use them.
    expect(detectCarrier("12345678901")).toBeNull()
    expect(detectCarrier("1234567890")).toBeNull()
  })

  it("links each carrier's own tracking page", () => {
    expect(trackingUrl("packeta", "Z1234567890")).toBe("https://tracking.packeta.com/en/?id=Z1234567890")
    expect(trackingUrl("ceska_posta", "DR1234567890C")).toContain("parcelNumbers=DR1234567890C")
    for (const c of ["ppl", "dpd", "gls", "dhl"] as const) expect(trackingUrl(c, "12345678901")).toMatch(/^https:\/\/.+12345678901/)
    expect(trackingUrl("other", "X")).toBeNull()
  })
})

describe("extractTracking", () => {
  it("finds a Packeta barcode with spaces and the label after it", () => {
    const text = "Z 123 4567 890 New headphones"
    const found = extractTracking(text)
    expect(found).toMatchObject({ number: "Z1234567890", carrier: "packeta", sure: true })
    expect(labelFrom(text, found!.raw)).toBe("New headphones")
  })

  it("reads a forwarded Czech SMS and email", () => {
    const sms = "Zásilkovna: Vaše zásilka Z 987 6543 210 je připravena k vyzvednutí na Z-BOX Praha 5, Anděl do 28.12."
    expect(extractTracking(sms)).toMatchObject({ number: "Z9876543210", carrier: "packeta" })
    const email = "Dobrý den,\nvaše zásilka č. DR1234567890C byla podána.\nSledovat: https://www.postaonline.cz/trackandtrace/-/zasilka/cislo?parcelNumbers=DR1234567890C\nČeská pošta"
    const found = extractTracking(email)
    expect(found).toMatchObject({ number: "DR1234567890C", carrier: "ceska_posta", sure: true })
    // A long message gives no label.
    expect(labelFrom(email, found!.raw)).toBe("")
  })

  it("takes a carrier named in the text for bare digits", () => {
    expect(extractTracking("Your PPL parcel 12345678901 is on its way")).toMatchObject({ number: "12345678901", carrier: "ppl", sure: true })
    expect(extractTracking("GLS: package 98765432109 arrives tomorrow")).toMatchObject({ number: "98765432109", carrier: "gls" })
    // Packeta's packet id without its Z.
    expect(extractTracking("Zásilkovna 1234567890")).toMatchObject({ number: "Z1234567890", carrier: "packeta" })
    // No carrier named: a number, no carrier.
    expect(extractTracking("parcel 12345678901")).toMatchObject({ number: "12345678901", carrier: null, sure: false })
  })

  it("reads the number out of a tracking link", () => {
    expect(extractTracking("https://tracking.packeta.com/cs/?id=Z1234567890")).toMatchObject({ number: "Z1234567890", carrier: "packeta" })
    expect(extractTracking("https://www.ppl.cz/vyhledat-zasilku?shipmentId=40012345678")).toMatchObject({ number: "40012345678", carrier: "ppl" })
  })

  it("finds nothing in ordinary text", () => {
    expect(extractTracking("Buy milk tomorrow")).toBeNull()
    expect(extractTracking("Call +420 777 123 456")).toBeNull()
    expect(carrierHint("PPL or DPD?")).toBeNull()
  })

  it("has a hint pattern the bot can use as is (case-insensitive)", () => {
    const re = new RegExp(TRACKING_HINT, "i")
    expect(re.test("z 123 4567 890")).toBe(true)
    expect(re.test("dr1234567890c")).toBe(true)
    expect(re.test("Buy milk")).toBe(false)
  })
})

describe("nextCheck", () => {
  const now = new Date("2026-12-22T12:00:00Z")
  const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000)
  const minutes = (d: Date | null) => (d ? (d.getTime() - now.getTime()) / 60_000 : null)

  it("checks new and moving parcels every 30 minutes, quieter ones less often", () => {
    expect(minutes(nextCheck({ status: "in_transit", createdAt: ago(5), statusChangedAt: ago(5), failures: 0, now }))).toBe(30)
    expect(minutes(nextCheck({ status: "in_transit", createdAt: ago(100), statusChangedAt: ago(90), failures: 0, now }))).toBe(60)
    expect(minutes(nextCheck({ status: "pending", createdAt: ago(200), statusChangedAt: ago(200), failures: 0, now }))).toBe(180)
  })

  it("stops after a final status or 30 days", () => {
    expect(nextCheck({ status: "delivered", createdAt: ago(5), statusChangedAt: ago(1), failures: 0, now })).toBeNull()
    expect(nextCheck({ status: "returned", createdAt: ago(5), statusChangedAt: ago(1), failures: 0, now })).toBeNull()
    expect(nextCheck({ status: "in_transit", createdAt: ago(31 * 24), statusChangedAt: ago(1), failures: 0, now })).toBeNull()
  })

  it("backs off after failures and keeps a carrier's minimum", () => {
    const base = { status: "pending" as const, createdAt: ago(1), statusChangedAt: ago(1), now }
    expect(minutes(nextCheck({ ...base, failures: 3 }))).toBe(120)
    expect(minutes(nextCheck({ ...base, failures: 20 }))).toBe(360)
    expect(minutes(nextCheck({ ...base, failures: 0, minIntervalMs: 3600_000 }))).toBe(60)
  })
})
