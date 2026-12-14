import { describe, expect, it } from "vitest"
import {
  CATEGORIES,
  convertIds,
  EVERYDAY_FROM_US,
  EVERYDAY_TO_US,
  findCategory,
  findUnit,
  formatFeetInches,
  formatRounded,
  parseFeetInches,
  parseQuantity,
  roundToDecimals,
  roundToSigFigs,
  withDecimalComma,
} from "./units"

const T = " "

describe("unit tables", () => {
  it("have unique ids and valid defaults in every category", () => {
    for (const c of CATEGORIES) {
      const ids = c.units.map((x) => x.id)
      expect(new Set(ids).size, c.id).toBe(ids.length)
      expect(findUnit(c, c.from), `${c.id} from`).toBeDefined()
      expect(findUnit(c, c.to), `${c.id} to`).toBeDefined()
      for (const x of c.units) expect(x.factor > 0 && Number.isFinite(x.factor), `${c.id}:${x.id}`).toBe(true)
    }
  })

  it("every everyday pair points at real units", () => {
    for (const p of [...EVERYDAY_FROM_US, ...EVERYDAY_TO_US]) {
      expect(() => convertIds(p.category, 1, p.from, p.to)).not.toThrow()
    }
  })

  it("round-trips every unit through its base", () => {
    for (const c of CATEGORIES) {
      for (const a of c.units) {
        for (const b of c.units) {
          const there = convertIds(c.id, 3.7, a.id, b.id, 58.44)
          expect(convertIds(c.id, there, b.id, a.id, 58.44), `${c.id} ${a.id}→${b.id}`).toBeCloseTo(3.7, 9)
        }
      }
    }
  })
})

describe("conversions with known values", () => {
  it("pressure: 1 atm = 101325 Pa = 760 Torr ≈ 760 mmHg ≈ 14.696 psi", () => {
    expect(convertIds("pressure", 1, "atm", "pa")).toBeCloseTo(101325, 9)
    expect(convertIds("pressure", 1, "atm", "torr")).toBeCloseTo(760, 9)
    expect(convertIds("pressure", 1, "atm", "mmhg")).toBeCloseTo(760, 3)
    expect(convertIds("pressure", 1, "atm", "psi")).toBeCloseTo(14.6959488, 6)
    expect(convertIds("pressure", 1, "bar", "kpa")).toBeCloseTo(100, 12)
    expect(convertIds("pressure", 1013.25, "mbar", "atm")).toBeCloseTo(1, 12)
  })

  it("temperature is affine: 0 °C = 273.15 K = 32 °F", () => {
    expect(convertIds("temperature", 0, "c", "k")).toBeCloseTo(273.15, 10)
    expect(convertIds("temperature", 0, "c", "f")).toBeCloseTo(32, 10)
    expect(convertIds("temperature", 32, "f", "c")).toBeCloseTo(0, 10)
    expect(convertIds("temperature", 100, "c", "f")).toBeCloseTo(212, 10)
    expect(convertIds("temperature", -40, "c", "f")).toBeCloseTo(-40, 10)
    expect(convertIds("temperature", 0, "k", "f")).toBeCloseTo(-459.67, 10)
    expect(convertIds("temperature", 98.6, "f", "c")).toBeCloseTo(37, 10)
  })

  it("energy: 1 kcal = 4184 J, 1 kWh = 3.6 MJ, 1 eV = 1.602176634e-19 J", () => {
    expect(convertIds("energy", 1, "kcal", "j")).toBeCloseTo(4184, 9)
    expect(convertIds("energy", 1, "kwh", "mj")).toBeCloseTo(3.6, 12)
    expect(convertIds("energy", 1, "ev", "j")).toBe(1.602176634e-19)
  })

  it("length and mass: 1 mi = 1609.344 m, 1 ft = 12 in, 1 lb = 453.59237 g", () => {
    expect(convertIds("length", 1, "mi", "m")).toBeCloseTo(1609.344, 9)
    expect(convertIds("length", 1, "ft", "in")).toBeCloseTo(12, 12)
    expect(convertIds("length", 1, "angstrom", "nm")).toBeCloseTo(0.1, 12)
    expect(convertIds("mass", 1, "lb", "g")).toBeCloseTo(453.59237, 9)
    expect(convertIds("mass", 1, "st", "lb")).toBeCloseTo(14, 12)
    expect(convertIds("mass", 1, "lb", "oz")).toBeCloseTo(16, 12)
  })

  it("fuel economy is inverse: 8 L/100 km ≈ 29.4 mpg (US) ≈ 35.3 mpg (UK)", () => {
    expect(convertIds("fuel", 8, "l100km", "mpg-us")).toBeCloseTo(29.4018, 3)
    expect(convertIds("fuel", 8, "l100km", "mpg-uk")).toBeCloseTo(35.3101, 3)
    expect(convertIds("fuel", 4, "l100km", "kml")).toBeCloseTo(25, 12)
    expect(convertIds("fuel", 30, "mpg-us", "l100km")).toBeCloseTo(7.8405, 3)
    // Zero consumption has no finite mpg.
    expect(convertIds("fuel", 0, "l100km", "mpg-us")).toBeNaN()
  })

  it("volume, area, speed, power, data, cooking", () => {
    expect(convertIds("volume", 1, "gal-us", "l")).toBeCloseTo(3.785411784, 12)
    expect(convertIds("volume", 1, "gal-uk", "floz-uk")).toBeCloseTo(160, 9)
    expect(convertIds("volume", 1, "ft3", "l")).toBeCloseTo(28.316846592, 9)
    expect(convertIds("area", 1, "ha", "a")).toBeCloseTo(100, 12)
    expect(convertIds("area", 1, "acre", "ft2")).toBeCloseTo(43560, 6)
    expect(convertIds("speed", 100, "kmh", "ms")).toBeCloseTo(27.7778, 4)
    expect(convertIds("speed", 1, "kn", "kmh")).toBeCloseTo(1.852, 12)
    expect(convertIds("power", 1, "hp", "w")).toBeCloseTo(745.69987158227, 8)
    expect(convertIds("power", 100, "kw", "ps")).toBeCloseTo(135.962, 3)
    expect(convertIds("data", 1, "gib", "mb")).toBeCloseTo(1073.741824, 9)
    expect(convertIds("data", 1, "b", "bit")).toBe(8)
    expect(convertIds("cooking", 1, "cup-us", "ml")).toBeCloseTo(236.5882365, 9)
    expect(convertIds("cooking", 1, "tbsp-us", "tsp-us")).toBeCloseTo(3, 12)
    expect(convertIds("density", 1, "g-cm3", "kg-m3")).toBeCloseTo(1000, 12)
    expect(convertIds("time", 1, "yr", "d")).toBeCloseTo(365.25, 12)
  })

  it("mass ↔ moles needs a molar mass", () => {
    expect(convertIds("amount", 1, "mol", "g", 58.44)).toBeCloseTo(58.44, 12)
    expect(convertIds("amount", 5.844, "g", "mmol", 58.44)).toBeCloseTo(100, 9)
    expect(convertIds("amount", 1, "mol", "n")).toBeCloseTo(6.02214076e23, -10)
    expect(convertIds("amount", 1, "mol", "g")).toBeNaN()
    expect(convertIds("amount", 1, "mol", "g", 0)).toBeNaN()
    // Same side: no molar mass needed.
    expect(convertIds("amount", 1, "g", "mg")).toBeCloseTo(1000, 12)
    // Blood glucose: 100 mg/dL ≈ 5.55 mmol/L (M = 180.16 g/mol).
    expect(convertIds("concentration", 100, "mg-dl", "mmol-l", 180.16)).toBeCloseTo(5.5506, 3)
    expect(convertIds("concentration", 0.9, "pct-wv", "mmol-l", 58.44)).toBeCloseTo(154.0, 1)
    expect(convertIds("concentration", 1, "mol-l", "mol-m3")).toBeCloseTo(1000, 12)
  })

  it("knows its categories", () => {
    expect(findCategory("pressure")?.label).toBe("Pressure")
    expect(findCategory("nope")).toBeUndefined()
  })
})

describe("parseQuantity", () => {
  it("reads dot, comma, sign, grouping and exponents", () => {
    expect(parseQuantity("1.5")?.value).toBe(1.5)
    expect(parseQuantity("1,5")?.value).toBe(1.5)
    expect(parseQuantity("−2")?.value).toBe(-2)
    expect(parseQuantity("1.2e-3")?.value).toBe(0.0012)
    expect(parseQuantity("1,2E3")?.value).toBe(1200)
    expect(parseQuantity("10 000")?.value).toBe(10000)
    expect(parseQuantity(".5")?.value).toBe(0.5)
    expect(parseQuantity("6.022×10^23")?.value).toBe(6.022e23)
  })

  it("rejects what isn't a number", () => {
    for (const bad of ["", "abc", "1.2.3", "1,2,3", "1e", "e5", "--1", "1e999"]) expect(parseQuantity(bad), bad).toBeNull()
  })

  it("counts significant figures", () => {
    const sf = (s: string) => parseQuantity(s)?.sigFigs
    expect(sf("0.00120")).toBe(3)
    expect(sf("1.200e3")).toBe(4)
    expect(sf("1200.")).toBe(4)
    expect(sf("101325")).toBe(6)
    expect(sf("1.50")).toBe(3)
    expect(sf("1,50")).toBe(3)
    expect(sf("007")).toBe(1)
    expect(sf("-0.050")).toBe(2)
    expect(sf("1.2e-3")).toBe(2)
    expect(sf("0")).toBe(1)
    expect(sf("0.000")).toBe(1)
  })

  it("treats trailing zeros of a whole number as ambiguous", () => {
    expect(parseQuantity("1200")).toMatchObject({ sigFigs: 2, ambiguous: true, maxSigFigs: 4 })
    expect(parseQuantity("100")).toMatchObject({ sigFigs: 1, ambiguous: true, maxSigFigs: 3 })
    expect(parseQuantity("1205")).toMatchObject({ sigFigs: 4, ambiguous: false })
    expect(parseQuantity("1200.0")).toMatchObject({ sigFigs: 5, ambiguous: false })
  })

  it("tracks decimal places for offsets", () => {
    expect(parseQuantity("25")?.decimals).toBe(0)
    expect(parseQuantity("25.0")?.decimals).toBe(1)
    expect(parseQuantity("0.120")?.decimals).toBe(3)
    expect(parseQuantity("1.2e3")?.decimals).toBe(-2)
    expect(parseQuantity("1.2e-3")?.decimals).toBe(4)
  })
})

describe("parseFeetInches", () => {
  it("reads heights", () => {
    expect(parseFeetInches(`5'10"`)?.value).toBe(70)
    expect(parseFeetInches("5′10″")?.value).toBe(70)
    expect(parseFeetInches("5 ft 10 in")?.value).toBe(70)
    expect(parseFeetInches("5ft10")?.value).toBe(70)
    expect(parseFeetInches("6'")?.value).toBe(72)
    expect(parseFeetInches(`5'10.5"`)).toMatchObject({ value: 70.5, sigFigs: 3, decimals: 1 })
    expect(parseFeetInches("5'10")?.sigFigs).toBe(3)
  })

  it("leaves other input alone", () => {
    expect(parseFeetInches("70")).toBeNull()
    expect(parseFeetInches("5.5")).toBeNull()
    expect(parseFeetInches("ft")).toBeNull()
  })
})

describe("rounding", () => {
  it("rounds to significant figures", () => {
    expect(roundToSigFigs(101325, 3)).toBe(101000)
    expect(roundToSigFigs(0.0012345, 2)).toBe(0.0012)
    expect(roundToSigFigs(9.996, 3)).toBe(10)
    expect(roundToSigFigs(-273.15, 2)).toBe(-270)
    expect(roundToSigFigs(0, 3)).toBe(0)
  })

  it("rounds to decimal places, including negative ones", () => {
    expect(roundToDecimals(273.15, 0)).toBe(273)
    expect(roundToDecimals(1473.15, -2)).toBe(1500)
    expect(roundToDecimals(0.125, 2)).toBe(0.13)
    expect(roundToDecimals(1.005, 2)).toBe(1.01)
    expect(roundToDecimals(-2.5, 0)).toBe(-3)
    expect(roundToSigFigs(1.005, 3)).toBe(1.01)
    expect(roundToSigFigs(1.602176634e-19, 3)).toBe(1.6e-19)
    expect(roundToSigFigs(0.1 + 0.2, 15)).toBe(0.3)
  })
})

describe("formatRounded", () => {
  it("keeps significant trailing zeros", () => {
    expect(formatRounded(2.4, { sigFigs: 3 })?.display).toBe("2.40")
    expect(formatRounded(1609.344, { sigFigs: 4 })?.display).toBe(`1${T}609`)
    expect(formatRounded(1609.344, { sigFigs: 6 })?.display).toBe(`1${T}609.34`)
    expect(formatRounded(0.0012, { sigFigs: 3 })?.display).toBe("0.00120")
    expect(formatRounded(9.996, { sigFigs: 3 })?.display).toBe("10.0")
  })

  it("writes plain copies for spreadsheets", () => {
    expect(formatRounded(101325, { sigFigs: 6 })?.copy).toBe("101325")
    expect(formatRounded(-1.5, { sigFigs: 2 })).toMatchObject({ display: "−1.5", copy: "-1.5" })
    expect(withDecimalComma("1.50", true)).toBe("1,50")
    expect(withDecimalComma("1.2e-3", true)).toBe("1,2e-3")
    expect(withDecimalComma("1.50", false)).toBe("1.50")
  })

  it("switches to scientific when asked or out of range", () => {
    expect(formatRounded(101325, { sigFigs: 3 }, true)).toMatchObject({ display: "1.01 × 10⁵", copy: "1.01e5" })
    expect(formatRounded(0.00012, { sigFigs: 2 }, true)).toMatchObject({ display: "1.2 × 10⁻⁴", copy: "1.2e-4" })
    expect(formatRounded(1.602176634e-19, { sigFigs: 4 })?.display).toBe("1.602 × 10⁻¹⁹")
    expect(formatRounded(6.02214076e23, { sigFigs: 3 })?.copy).toBe("6.02e23")
  })

  it("rounds offsets by decimal places", () => {
    expect(formatRounded(273.15, { decimals: 0 })?.display).toBe("273")
    expect(formatRounded(273.15, { decimals: 1 })?.display).toBe("273.2")
    expect(formatRounded(32.00000000000003, { decimals: 0 })?.display).toBe("32")
    expect(formatRounded(-0.2, { decimals: 0 })?.display).toBe("0")
    expect(formatRounded(0, { decimals: 2 })?.display).toBe("0.00")
    expect(formatRounded(1473.15, { decimals: -2 })?.display).toBe(`1${T}500`)
  })

  it("shows nothing for a missing result", () => {
    expect(formatRounded(Number.NaN, { sigFigs: 3 })).toBeNull()
  })
})

describe("formatFeetInches", () => {
  it("splits inches into feet and inches", () => {
    expect(formatFeetInches(70)).toBe("5 ft 10 in")
    expect(formatFeetInches(178 / 2.54)).toBe("5 ft 10 in")
    expect(formatFeetInches(71.97)).toBe("6 ft 0 in")
    expect(formatFeetInches(70.08, 1)).toBe("5 ft 10.1 in")
    expect(formatFeetInches(-1)).toBeNull()
  })
})
