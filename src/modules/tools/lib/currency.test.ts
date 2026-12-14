import { describe, expect, it } from "vitest"
import { parseCnbFile } from "@/modules/budget/fx/cnb"
import {
  buildRates,
  convert,
  CZK,
  findCurrency,
  formatAmount,
  formatIsoDay,
  formatIsoMonth,
  formatRate,
  quote,
  rateBasis,
  type FxCurrency,
  type FxRates,
} from "./currency"

const T = "\u202f"

const DAILY = parseCnbFile(`11 Dec 2026 #238
Country|Currency|Amount|Code|Rate
EMU|euro|1|EUR|24.495
Japan|yen|100|JPY|14.048
Indonesia|rupiah|1000|IDR|1.231
USA|dollar|1|USD|22.647
`)!

const MONTHLY = parseCnbFile(`30 Nov 2026 #11
Country|Currency|Amount|Code|Rate
Ukraine|hryvna|100|UAH|49.758
Kazakhstan|tenge|100|KZT|4.901
EMU|euro|1|EUR|99.999
`)!

const names: Record<string, string> = { EUR: "Euro", JPY: "Japanese Yen", IDR: "Indonesian Rupiah", USD: "US Dollar" }
const rates: FxRates = buildRates(DAILY, { file: MONTHLY, validMonth: "2026-12" }, (code) => names[code] ?? code)
const get = (code: string) => findCurrency(rates, code)!

describe("buildRates", () => {
  it("puts CZK first, then the daily fixing, then the monthly list, each by code", () => {
    expect(rates.currencies.map((c) => c.code)).toEqual(["CZK", "EUR", "IDR", "JPY", "USD", "KZT", "UAH"])
    expect(rates.dailyDate).toBe("2026-12-11")
    expect(rates.monthlyMonth).toBe("2026-12")
  })

  it("keeps the daily rate when a currency is in both lists", () => {
    expect(get("EUR")).toEqual({ code: "EUR", name: "Euro", units: 1, rate: 24.495, source: "daily" })
    expect(get("UAH")).toMatchObject({ units: 100, rate: 49.758, source: "monthly" })
  })

  it("works without the monthly list", () => {
    const only = buildRates(DAILY, null, (c) => c)
    expect(only.monthlyMonth).toBeNull()
    expect(only.currencies.some((c) => c.source === "monthly")).toBe(false)
  })
})

describe("convert", () => {
  it("converts to and from CZK", () => {
    expect(convert(100, get("EUR"), CZK)).toBeCloseTo(2449.5, 9)
    expect(convert(2449.5, CZK, get("EUR"))).toBeCloseTo(100, 9)
  })

  it("honours ČNB's amount units", () => {
    expect(convert(100, get("JPY"), CZK)).toBeCloseTo(14.048, 9)
    expect(convert(1, get("JPY"), CZK)).toBeCloseTo(0.14048, 9)
    expect(convert(1000, get("IDR"), CZK)).toBeCloseTo(1.231, 9)
  })

  it("crosses two foreign currencies through CZK", () => {
    expect(convert(1, get("EUR"), get("USD"))).toBeCloseTo(24.495 / 22.647, 9)
    expect(convert(1, get("EUR"), get("JPY"))).toBeCloseTo(24.495 / 0.14048, 6)
    expect(convert(100, get("UAH"), get("EUR"))).toBeCloseTo(49.758 / 24.495, 9)
  })

  it("returns the amount unchanged for the same currency", () => {
    expect(convert(42, get("EUR"), get("EUR"))).toBe(42)
  })
})

describe("quote", () => {
  it("quotes as many units as ČNB does", () => {
    expect(quote(get("EUR"), CZK)).toEqual({ quantity: 1, value: 24.495 })
    const jpy = quote(get("JPY"), CZK)
    expect(jpy.quantity).toBe(100)
    expect(jpy.value).toBeCloseTo(14.048, 9)
    expect(quote(CZK, get("EUR")).quantity).toBe(1)
  })
})

describe("formatting", () => {
  it("formats rates at ČNB precision", () => {
    expect(formatRate(24.495)).toBe("24.495")
    expect(formatRate(24.47)).toBe("24.470")
    expect(formatRate(174.3664)).toBe("174.366")
    expect(formatRate(5.483)).toBe("5.483")
    expect(formatRate(1.08159)).toBe("1.0816")
    expect(formatRate(0.040824)).toBe("0.04082")
    expect(formatRate(Number.NaN)).toBe("—")
  })

  it("formats amounts with two decimals, more for small values", () => {
    expect(formatAmount(2449.5)).toBe(`2${T}449.50`)
    expect(formatAmount(0)).toBe("0.00")
    expect(formatAmount(0.5)).toBe("0.50")
    expect(formatAmount(0.040824)).toBe("0.0408")
    expect(formatAmount(0.0012345)).toBe("0.00123")
    expect(formatAmount(Number.POSITIVE_INFINITY)).toBe("—")
  })

  it("writes dates and months", () => {
    expect(formatIsoDay("2026-12-11")).toBe("11 Dec 2026")
    expect(formatIsoDay("2026-01-02")).toBe("2 Jan 2026")
    expect(formatIsoMonth("2026-12")).toBe("December 2026")
  })
})

describe("rateBasis", () => {
  it("names the daily fixing for daily currencies", () => {
    expect(rateBasis(get("EUR"), CZK, rates)).toBe("ČNB fixing of 11 Dec 2026")
    expect(rateBasis(get("EUR"), get("USD"), rates)).toBe("ČNB fixing of 11 Dec 2026")
    expect(rateBasis(CZK, CZK, rates)).toBe("ČNB fixing of 11 Dec 2026")
  })

  it("names the monthly list for other currencies", () => {
    expect(rateBasis(get("UAH"), CZK, rates)).toBe("ČNB monthly rate for December 2026")
    expect(rateBasis(get("UAH"), get("UAH"), rates)).toBe("ČNB monthly rate for December 2026")
  })

  it("names both when a pair mixes them", () => {
    expect(rateBasis(get("UAH"), get("EUR"), rates)).toBe(
      "UAH: ČNB monthly rate for December 2026 · EUR: fixing of 11 Dec 2026",
    )
  })

  it("never claims a month it doesn't know", () => {
    const monthly: FxCurrency = { code: "UAH", name: "UAH", units: 100, rate: 49.758, source: "monthly" }
    expect(rateBasis(monthly, CZK, { ...rates, monthlyMonth: null })).toBe("ČNB monthly rate")
  })
})
