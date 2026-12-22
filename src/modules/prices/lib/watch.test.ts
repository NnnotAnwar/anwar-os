import { describe, expect, it } from "vitest"
import { formatDelta, formatPercent, formatPrice, percentChange } from "./format"
import { canonicalUrl, shopName } from "./shops"
import { alertFor, isLowest, needsPoint, nextCheckAt, outcomeOfStatus, statusAfter, targetFromText, type Observation } from "./watch"

const now = new Date("2026-12-22T10:00:00Z")
const hours = (d: Date) => (d.getTime() - now.getTime()) / 3_600_000
const at = (priceMinor: number | null, availability: Observation["availability"] = "in_stock", currency = "CZK"): Observation => ({
  priceMinor,
  currency,
  availability,
})

describe("nextCheckAt", () => {
  it("checks a priced watch every 6–12 hours, spread by jitter", () => {
    expect(hours(nextCheckAt(now, { kind: "ok" }, 0, () => 0))).toBe(6)
    expect(hours(nextCheckAt(now, { kind: "ok" }, 0, () => 0.999999))).toBeCloseTo(12, 3)
  })

  it("backs off transient errors from 30 minutes, never past the normal interval", () => {
    expect(hours(nextCheckAt(now, { kind: "error" }, 1, () => 0.5))).toBeCloseTo(0.5)
    expect(hours(nextCheckAt(now, { kind: "error" }, 2, () => 0.5))).toBeCloseTo(1)
    expect(hours(nextCheckAt(now, { kind: "error" }, 9, () => 0.5))).toBeCloseTo(6)
  })

  it("leaves pages without a price for a day and blocked ones for 3–4 days", () => {
    expect(hours(nextCheckAt(now, { kind: "no-price" }, 0, () => 0))).toBe(24)
    expect(hours(nextCheckAt(now, { kind: "blocked" }, 0, () => 0))).toBe(72)
    expect(hours(nextCheckAt(now, { kind: "robots" }, 0, () => 1))).toBe(96)
  })
})

describe("statusAfter and outcomeOfStatus", () => {
  it("marks blocks, robots.txt and missing prices unavailable; errors only after three in a row", () => {
    expect(statusAfter({ kind: "ok" }, 0)).toEqual({ status: "ok", reason: null })
    expect(statusAfter({ kind: "blocked" }, 0)).toEqual({ status: "unavailable", reason: "blocked" })
    expect(statusAfter({ kind: "error" }, 2)).toBeNull()
    expect(statusAfter({ kind: "error" }, 3)).toEqual({ status: "unavailable", reason: "unreachable" })
  })

  it("reads 401/403/429/451 as a block, 404/410 as gone, the rest as transient", () => {
    expect(outcomeOfStatus(403)).toEqual({ kind: "blocked" })
    expect(outcomeOfStatus(429)).toEqual({ kind: "blocked" })
    expect(outcomeOfStatus(410)).toEqual({ kind: "not-found" })
    expect(outcomeOfStatus(503)).toEqual({ kind: "error" })
    expect(outcomeOfStatus(null)).toEqual({ kind: "error" })
  })
})

describe("alertFor", () => {
  const drop = { mode: "drop" as const, targetMinor: null }
  const target = { mode: "target" as const, targetMinor: 800000 }
  const stock = { mode: "stock" as const, targetMinor: null }

  it("never alerts on the first price, a rise, the same price or a change of currency", () => {
    expect(alertFor(drop, null, at(799000))).toBeNull()
    expect(alertFor(drop, at(799000), at(899000))).toBeNull()
    expect(alertFor(drop, at(799000), at(799000))).toBeNull()
    expect(alertFor(drop, at(899000, "in_stock", "EUR"), at(799000))).toBeNull()
    expect(alertFor(drop, at(899000), at(null))).toBeNull()
  })

  it("any drop: a lower price, or back in stock", () => {
    expect(alertFor(drop, at(899000), at(799000))).toBe("drop")
    expect(alertFor(drop, at(799000, "out_of_stock"), at(799000))).toBe("stock")
  })

  it("target: crossing it, a further drop below it, or back in stock below it", () => {
    expect(alertFor(target, at(899000), at(850000))).toBeNull()
    expect(alertFor(target, at(899000), at(800000))).toBe("target")
    expect(alertFor(target, at(799000), at(749000))).toBe("target")
    expect(alertFor(target, at(799000), at(799000))).toBeNull()
    expect(alertFor(target, at(799000), at(810000))).toBeNull()
    expect(alertFor(target, at(799000, "out_of_stock"), at(799000))).toBe("target")
    expect(alertFor({ mode: "target", targetMinor: null }, at(899000), at(1))).toBeNull()
  })

  it("stock: only out of stock → in stock", () => {
    expect(alertFor(stock, at(899000), at(799000))).toBeNull()
    expect(alertFor(stock, at(899000, "out_of_stock"), at(999000))).toBe("stock")
    expect(alertFor(stock, at(899000, "preorder"), at(899000))).toBeNull()
  })
})

describe("targetFromText", () => {
  it.each([
    ["7500", 750000],
    ["7 499 Kč", 749900],
    ["below 7 499,-", 749900],
    ["129.90 €", 12990],
    ["for Mum", null],
    ["", null],
    ["-5", null],
  ])("%s → %s", (text, expected) => {
    expect(targetFromText(text)).toBe(expected)
  })
})

describe("history", () => {
  it("is the lowest so far only with earlier prices, all at least as high", () => {
    expect(isLowest(799000, [899000, 799000])).toBe(true)
    expect(isLowest(799000, [749000, 899000])).toBe(false)
    expect(isLowest(799000, [])).toBe(false)
  })

  it("keeps a point on a change, else one a day", () => {
    const last = { ...at(799000), at: new Date(now.getTime() - 3_600_000) }
    expect(needsPoint(null, at(799000), now)).toBe(true)
    expect(needsPoint(last, at(799000), now)).toBe(false)
    expect(needsPoint(last, at(789000), now)).toBe(true)
    expect(needsPoint(last, at(799000, "out_of_stock"), now)).toBe(true)
    expect(needsPoint({ ...last, at: new Date(now.getTime() - 21 * 3_600_000) }, at(799000), now)).toBe(true)
  })
})

describe("format", () => {
  it("writes crowns the Czech way and changes with a real minus", () => {
    expect(formatPrice(799000, "CZK")).toBe("7 990 Kč")
    expect(formatPrice(12990, "EUR")).toBe("€129.90")
    expect(formatDelta(-100000, "CZK")).toBe("−1 000")
    expect(formatDelta(25000, "CZK")).toBe("+250")
    expect(formatDelta(-1250, "EUR")).toBe("−12.50")
  })

  it("rounds percentages to one decimal", () => {
    expect(percentChange(899000, 799000)).toBe(-11.1)
    expect(percentChange(null, 1)).toBeNull()
    expect(formatPercent(-11.1)).toBe("−11.1 %")
    expect(formatPercent(3)).toBe("+3 %")
  })
})

describe("canonicalUrl", () => {
  it("drops the fragment and tracking parameters, keeps the rest", () => {
    expect(canonicalUrl("https://www.alza.cz/sony-d123.htm?utm_source=x&gclid=1&color=black#reviews")).toBe("https://www.alza.cz/sony-d123.htm?color=black")
    expect(canonicalUrl("https://www.alza.cz/sony-d123.htm?srsltid=abc")).toBe("https://www.alza.cz/sony-d123.htm")
  })
})

describe("shopName", () => {
  it("knows the usual shops, else the site name, else the domain", () => {
    expect(shopName("https://www.alza.cz/sony-d123.htm")).toBe("Alza")
    expect(shopName("https://www.ikea.com/cz/cs/p/kallax")).toBe("IKEA")
    expect(shopName("https://www.czc.cz/x")).toBe("CZC")
    expect(shopName("https://shop.example.cz/x", "Example Shop")).toBe("Example Shop")
    expect(shopName("https://www.example.cz/x")).toBe("example.cz")
  })
})
