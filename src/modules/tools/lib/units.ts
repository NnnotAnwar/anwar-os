/**
 * Unit tables and conversions for the unit converter. A hand-written table:
 * smaller than a units library, and the odd cases (temperature offsets, fuel
 * economy that runs the other way, mass ↔ moles) are spelled out where they
 * happen. Every factor is exact by definition unless a comment says otherwise.
 *
 * A unit converts through its category's base unit:
 *   linear   base = value × factor
 *   offset   base = (value + offset) × factor     (temperatures, base kelvin)
 *   inverse  base = factor / value                (L/100 km, base km/L)
 * Units with `group: "mass"` (amount and concentration) have a gram-based
 * base; crossing between them and the molar units needs a molar mass.
 */

export type Unit = {
  id: string
  /** Shown next to numbers. */
  symbol: string
  /** Shown in selects and lists. */
  name: string
  factor: number
  offset?: number
  inverse?: boolean
  group?: "mass"
}

export type CategoryId =
  | "length"
  | "mass"
  | "volume"
  | "temperature"
  | "pressure"
  | "energy"
  | "power"
  | "amount"
  | "concentration"
  | "density"
  | "area"
  | "speed"
  | "time"
  | "data"
  | "cooking"
  | "fuel"

export type Category = {
  id: CategoryId
  label: string
  units: Unit[]
  from: string
  to: string
  /** Shows the molar mass field: some units here are mass-based. */
  molar?: boolean
}

const INCH = 0.0254
const FOOT = 0.3048
const MILE = 1609.344
const POUND = 0.45359237
const GAL_US = 3.785411784 // litres
const GAL_UK = 4.54609 // litres
const STANDARD_GRAVITY = 9.80665
const BTU_IT = 1055.05585262 // joules
export const AVOGADRO = 6.02214076e23

const u = (id: string, symbol: string, name: string, factor: number, extra?: Partial<Unit>): Unit => ({
  id,
  symbol,
  name,
  factor,
  ...extra,
})

export const CATEGORIES: Category[] = [
  {
    id: "length",
    label: "Length",
    from: "m",
    to: "ft",
    units: [
      u("km", "km", "kilometre", 1000),
      u("m", "m", "metre", 1),
      u("cm", "cm", "centimetre", 0.01),
      u("mm", "mm", "millimetre", 0.001),
      u("um", "µm", "micrometre", 1e-6),
      u("nm", "nm", "nanometre", 1e-9),
      u("angstrom", "Å", "ångström", 1e-10),
      u("mi", "mi", "mile", MILE),
      u("yd", "yd", "yard", 0.9144),
      u("ft", "ft", "foot", FOOT),
      u("in", "in", "inch", INCH),
      u("nmi", "nmi", "nautical mile", 1852),
    ],
  },
  {
    id: "mass",
    label: "Mass",
    from: "kg",
    to: "lb",
    units: [
      u("t", "t", "tonne", 1000),
      u("kg", "kg", "kilogram", 1),
      u("g", "g", "gram", 1e-3),
      u("mg", "mg", "milligram", 1e-6),
      u("ug", "µg", "microgram", 1e-9),
      u("st", "st", "stone", 14 * POUND),
      u("lb", "lb", "pound", POUND),
      u("oz", "oz", "ounce", POUND / 16),
      // CODATA 2022 recommended value (measured, not defined).
      u("da", "Da", "dalton (u)", 1.66053906892e-27),
    ],
  },
  {
    id: "volume",
    label: "Volume",
    from: "l",
    to: "gal-us",
    units: [
      u("m3", "m³", "cubic metre", 1000),
      u("l", "L", "litre (dm³)", 1),
      u("dl", "dL", "decilitre", 0.1),
      u("ml", "mL", "millilitre (cm³)", 1e-3),
      u("ul", "µL", "microlitre", 1e-6),
      u("gal-us", "gal (US)", "gallon (US)", GAL_US),
      u("qt-us", "qt (US)", "quart (US)", GAL_US / 4),
      u("pt-us", "pt (US)", "pint (US)", GAL_US / 8),
      u("floz-us", "fl oz (US)", "fluid ounce (US)", GAL_US / 128),
      u("gal-uk", "gal (UK)", "gallon (UK)", GAL_UK),
      u("pt-uk", "pt (UK)", "pint (UK)", GAL_UK / 8),
      u("floz-uk", "fl oz (UK)", "fluid ounce (UK)", GAL_UK / 160),
      u("ft3", "ft³", "cubic foot", FOOT ** 3 * 1000),
      u("in3", "in³", "cubic inch", INCH ** 3 * 1000),
    ],
  },
  {
    id: "temperature",
    label: "Temperature",
    from: "c",
    to: "f",
    units: [
      u("c", "°C", "degree Celsius", 1, { offset: 273.15 }),
      u("k", "K", "kelvin", 1),
      u("f", "°F", "degree Fahrenheit", 5 / 9, { offset: 459.67 }),
    ],
  },
  {
    id: "pressure",
    label: "Pressure",
    from: "atm",
    to: "kpa",
    units: [
      u("pa", "Pa", "pascal", 1),
      u("hpa", "hPa", "hectopascal", 100),
      u("kpa", "kPa", "kilopascal", 1000),
      u("mpa", "MPa", "megapascal", 1e6),
      u("bar", "bar", "bar", 1e5),
      u("mbar", "mbar", "millibar", 100),
      u("atm", "atm", "standard atmosphere", 101325),
      u("torr", "Torr", "torr (1/760 atm)", 101325 / 760),
      // Conventional millimetre of mercury; differs from the torr in the 7th digit.
      u("mmhg", "mmHg", "millimetre of mercury", 133.322387415),
      u("psi", "psi", "pound per square inch", (POUND * STANDARD_GRAVITY) / INCH ** 2),
    ],
  },
  {
    id: "energy",
    label: "Energy",
    from: "kcal",
    to: "kj",
    units: [
      u("j", "J", "joule", 1),
      u("kj", "kJ", "kilojoule", 1000),
      u("mj", "MJ", "megajoule", 1e6),
      u("cal", "cal", "calorie (thermochemical)", 4.184),
      u("kcal", "kcal", "kilocalorie", 4184),
      u("ev", "eV", "electronvolt", 1.602176634e-19),
      u("wh", "Wh", "watt-hour", 3600),
      u("kwh", "kWh", "kilowatt-hour", 3.6e6),
      u("btu", "BTU", "British thermal unit (IT)", BTU_IT),
    ],
  },
  {
    id: "power",
    label: "Power",
    from: "kw",
    to: "ps",
    units: [
      u("mw", "mW", "milliwatt", 1e-3),
      u("w", "W", "watt", 1),
      u("kw", "kW", "kilowatt", 1000),
      u("megaw", "MW", "megawatt", 1e6),
      // The car "horsepower" on Czech papers (koňská síla, k) is the metric one.
      u("ps", "PS", "metric horsepower (k)", 735.49875),
      u("hp", "hp", "horsepower (US/UK)", 550 * FOOT * POUND * STANDARD_GRAVITY),
      u("kcalh", "kcal/h", "kilocalorie per hour", 4184 / 3600),
      u("btuh", "BTU/h", "BTU per hour", BTU_IT / 3600),
    ],
  },
  {
    id: "amount",
    label: "Amount",
    from: "mol",
    to: "g",
    molar: true,
    units: [
      u("kmol", "kmol", "kilomole", 1000),
      u("mol", "mol", "mole", 1),
      u("mmol", "mmol", "millimole", 1e-3),
      u("umol", "µmol", "micromole", 1e-6),
      u("nmol", "nmol", "nanomole", 1e-9),
      u("n", "particles", "particles (× Nₐ)", 1 / AVOGADRO),
      u("kg", "kg", "kilogram", 1000, { group: "mass" }),
      u("g", "g", "gram", 1, { group: "mass" }),
      u("mg", "mg", "milligram", 1e-3, { group: "mass" }),
      u("ug", "µg", "microgram", 1e-6, { group: "mass" }),
    ],
  },
  {
    id: "concentration",
    label: "Concentration",
    from: "mol-l",
    to: "g-l",
    molar: true,
    units: [
      u("mol-l", "mol/L", "mol/L (M)", 1),
      u("mmol-l", "mmol/L", "mmol/L (mM)", 1e-3),
      u("umol-l", "µmol/L", "µmol/L (µM)", 1e-6),
      u("nmol-l", "nmol/L", "nmol/L (nM)", 1e-9),
      u("mol-m3", "mol/m³", "mol/m³", 1e-3),
      u("g-l", "g/L", "g/L (mg/mL)", 1, { group: "mass" }),
      u("mg-l", "mg/L", "mg/L (≈ ppm in water)", 1e-3, { group: "mass" }),
      u("ug-l", "µg/L", "µg/L (≈ ppb in water)", 1e-6, { group: "mass" }),
      u("mg-dl", "mg/dL", "mg/dL (US lab results)", 1e-2, { group: "mass" }),
      u("pct-wv", "% w/v", "% w/v (g per 100 mL)", 10, { group: "mass" }),
    ],
  },
  {
    id: "density",
    label: "Density",
    from: "g-cm3",
    to: "kg-m3",
    units: [
      u("kg-m3", "kg/m³", "kg/m³", 1),
      u("g-cm3", "g/cm³", "g/cm³ (g/mL)", 1000),
      u("kg-l", "kg/L", "kg/L", 1000),
      u("g-l", "g/L", "g/L", 1),
      u("lb-ft3", "lb/ft³", "pound per cubic foot", POUND / FOOT ** 3),
      u("lb-gal", "lb/gal", "pound per gallon (US)", POUND / (GAL_US / 1000)),
    ],
  },
  {
    id: "area",
    label: "Area",
    from: "m2",
    to: "ft2",
    units: [
      u("km2", "km²", "square kilometre", 1e6),
      u("ha", "ha", "hectare", 1e4),
      u("a", "a", "are (ar)", 100),
      u("m2", "m²", "square metre", 1),
      u("cm2", "cm²", "square centimetre", 1e-4),
      u("mm2", "mm²", "square millimetre", 1e-6),
      u("mi2", "mi²", "square mile", MILE ** 2),
      u("acre", "acre", "acre", 4046.8564224),
      u("yd2", "yd²", "square yard", 0.9144 ** 2),
      u("ft2", "ft²", "square foot", FOOT ** 2),
      u("in2", "in²", "square inch", INCH ** 2),
    ],
  },
  {
    id: "speed",
    label: "Speed",
    from: "kmh",
    to: "mph",
    units: [
      u("ms", "m/s", "metre per second", 1),
      u("kmh", "km/h", "kilometre per hour", 1 / 3.6),
      u("mph", "mph", "mile per hour", MILE / 3600),
      u("kn", "kn", "knot", 1852 / 3600),
      u("fts", "ft/s", "foot per second", FOOT),
    ],
  },
  {
    id: "time",
    label: "Time",
    from: "h",
    to: "min",
    units: [
      u("ns", "ns", "nanosecond", 1e-9),
      u("us", "µs", "microsecond", 1e-6),
      u("ms", "ms", "millisecond", 1e-3),
      u("s", "s", "second", 1),
      u("min", "min", "minute", 60),
      u("h", "h", "hour", 3600),
      u("d", "d", "day", 86400),
      u("wk", "wk", "week", 604800),
      u("yr", "yr", "year (365.25 d)", 365.25 * 86400),
    ],
  },
  {
    id: "data",
    label: "Data",
    from: "mb",
    to: "mib",
    units: [
      u("bit", "bit", "bit", 1 / 8),
      u("b", "B", "byte", 1),
      u("kb", "kB", "kilobyte (1000)", 1e3),
      u("mb", "MB", "megabyte", 1e6),
      u("gb", "GB", "gigabyte", 1e9),
      u("tb", "TB", "terabyte", 1e12),
      u("kib", "KiB", "kibibyte (1024)", 1024),
      u("mib", "MiB", "mebibyte", 1024 ** 2),
      u("gib", "GiB", "gibibyte", 1024 ** 3),
      u("tib", "TiB", "tebibyte", 1024 ** 4),
    ],
  },
  {
    id: "cooking",
    label: "Cooking",
    from: "cup-us",
    to: "ml",
    units: [
      u("ml", "mL", "millilitre", 1e-3),
      u("dl", "dL", "decilitre (Czech recipes)", 0.1),
      u("l", "L", "litre", 1),
      u("tsp-metric", "tsp", "teaspoon, lžička (5 mL)", 0.005),
      u("tbsp-metric", "tbsp", "tablespoon, lžíce (15 mL)", 0.015),
      u("cup-metric", "cup", "metric cup (250 mL)", 0.25),
      u("tsp-us", "tsp (US)", "teaspoon (US)", GAL_US / 768),
      u("tbsp-us", "tbsp (US)", "tablespoon (US)", GAL_US / 256),
      u("cup-us", "cup (US)", "cup (US)", GAL_US / 16),
      u("floz-us", "fl oz (US)", "fluid ounce (US)", GAL_US / 128),
    ],
  },
  {
    id: "fuel",
    label: "Fuel economy",
    from: "l100km",
    to: "mpg-us",
    units: [
      u("l100km", "L/100 km", "litres per 100 km", 100, { inverse: true }),
      u("kml", "km/L", "kilometres per litre", 1),
      u("mpg-us", "mpg (US)", "miles per gallon (US)", MILE / 1000 / GAL_US),
      u("mpg-uk", "mpg (UK)", "miles per gallon (UK)", MILE / 1000 / GAL_UK),
    ],
  },
]

export function findCategory(id: string | undefined): Category | undefined {
  return CATEGORIES.find((c) => c.id === id)
}

export function findUnit(category: Category, id: string | undefined): Unit | undefined {
  return category.units.find((x) => x.id === id)
}

export function toBase(unit: Unit, value: number): number {
  if (unit.inverse) return unit.factor / value
  return (value + (unit.offset ?? 0)) * unit.factor
}

export function fromBase(unit: Unit, base: number): number {
  if (unit.inverse) return unit.factor / base
  return base / unit.factor - (unit.offset ?? 0)
}

/** True when from → to needs a molar mass (grams on one side, moles on the other). */
export function needsMolarMass(from: Unit, to: Unit): boolean {
  return (from.group === "mass") !== (to.group === "mass")
}

/**
 * Converts `value` from one unit to another of the same category. `molarMass`
 * (g/mol) is only read when one side is mass-based and the other molar; NaN
 * when it is missing or not positive. Non-finite results (0 L/100 km) are NaN.
 */
export function convert(value: number, from: Unit, to: Unit, molarMass?: number): number {
  let base = toBase(from, value)
  if (needsMolarMass(from, to)) {
    if (molarMass === undefined || !(molarMass > 0)) return Number.NaN
    base = from.group === "mass" ? base / molarMass : base * molarMass
  }
  const out = fromBase(to, base)
  return Number.isFinite(out) ? out : Number.NaN
}

/** Convenience for tests and fixed pairs: convert by ids within a category. */
export function convertIds(categoryId: CategoryId, value: number, fromId: string, toId: string, molarMass?: number): number {
  const category = findCategory(categoryId)
  const from = category && findUnit(category, fromId)
  const to = category && findUnit(category, toId)
  if (!from || !to) throw new Error(`Unknown unit ${categoryId}:${fromId}→${toId}`)
  return convert(value, from, to, molarMass)
}

/* ------------------------------------------------------------------ */
/* Reading a typed number and its precision                           */
/* ------------------------------------------------------------------ */

export type Quantity = {
  value: number
  /** Significant figures as written (zero counts as 1). */
  sigFigs: number
  /** True for a whole number with trailing zeros, like 1200: they may or may not be significant. */
  ambiguous: boolean
  /** With every trailing zero counted: 1200 → 4. Equals sigFigs when not ambiguous. */
  maxSigFigs: number
  /** Decimal places of the value as written: 0.120 → 3, 1.2e3 → −2. */
  decimals: number
}

/**
 * Reads "1.5", "1,5", "−2", "1.2e-3", "1,2E3", "10 000". Commas are decimal
 * separators (only one separator allowed), spaces are grouping. Returns null
 * for anything else.
 */
export function parseQuantity(raw: string): Quantity | null {
  const text = raw
    .trim()
    .replace(/[\s   ]/g, "")
    .replace(/[−–]/g, "-")
    .replace(/[×x·*]10\^?([-+]?\d+)$/i, "e$1")
  const match = /^([-+]?)(\d+(?:[.,]\d*)?|[.,]\d+)(?:e([-+]?\d+))?$/i.exec(text)
  if (!match) return null
  const mantissa = match[2].replace(",", ".")
  const exponent = match[3] ? Number(match[3]) : 0
  const value = Number(`${match[1]}${mantissa}e${exponent}`)
  if (!Number.isFinite(value)) return null

  const [intPart, fracPart] = mantissa.split(".")
  const hasPoint = fracPart !== undefined
  const fracDigits = fracPart ?? ""
  const decimals = fracDigits.length - exponent
  const digits = `${intPart}${fracDigits}`.replace(/^0+/, "")

  if (digits === "") return { value, sigFigs: 1, ambiguous: false, maxSigFigs: 1, decimals }
  if (hasPoint) return { value, sigFigs: digits.length, ambiguous: false, maxSigFigs: digits.length, decimals }
  const trimmed = digits.replace(/0+$/, "")
  return {
    value,
    sigFigs: trimmed.length,
    ambiguous: trimmed.length < digits.length,
    maxSigFigs: digits.length,
    decimals,
  }
}

/**
 * Feet and inches as people write a height: 5'10", 5′ 10″, 5 ft 10 in, 5ft10,
 * 6'. Returns the total in inches, or null when it isn't that shape. The
 * precision counts the inches as written (to the inch, or its decimals), with
 * at least 3 significant figures: a height to the inch is good to ~1 %.
 */
export function parseFeetInches(raw: string): Quantity | null {
  const text = raw.trim().toLowerCase().replace(/,/g, ".")
  const match = /^(\d+)\s*(?:'|′|’|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|″|”|''|′′|in|inch|inches)?)?$/.exec(text)
  if (!match) return null
  const feet = Number(match[1])
  const inchText = match[2] ?? "0"
  const inches = Number(inchText)
  const decimals = inchText.split(".")[1]?.length ?? 0
  const value = feet * 12 + inches
  const intDigits = String(Math.trunc(value)).replace(/^0+/, "").length
  const sigFigs = Math.max(3, intDigits + decimals)
  return { value, sigFigs, ambiguous: false, maxSigFigs: sigFigs, decimals }
}

/* ------------------------------------------------------------------ */
/* Rounding and writing numbers out                                   */
/* ------------------------------------------------------------------ */

const MAX_SIG = 15

/*
 * Rounding works on the decimal digits, not the binary value: 273.15 is stored
 * as 273.149999…, and toFixed(1) would give 273.1 where a person expects
 * 273.2. Halves round away from zero.
 */
function shift(value: number, places: number): number {
  const [mantissa, exp] = value.toExponential().split("e")
  return Number(`${mantissa}e${Number(exp) + places}`)
}

/** Rounds to `decimals` places; a negative count rounds to tens, hundreds… */
export function roundToDecimals(value: number, decimals: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  // Drop float noise first (0.1 + 0.2 → 0.3), then round the clean decimal.
  const clean = Number(value.toPrecision(15))
  const sign = clean < 0 ? -1 : 1
  return sign * shift(Math.round(shift(Math.abs(clean), decimals)), -decimals) || 0
}

export function roundToSigFigs(value: number, sigFigs: number): number {
  if (!Number.isFinite(value) || value === 0) return value
  const sig = clamp(Math.round(sigFigs), 1, MAX_SIG)
  const magnitude = Math.floor(Math.log10(Math.abs(Number(value.toPrecision(15)))))
  return roundToDecimals(value, sig - 1 - magnitude)
}

/** How a number is rounded: to significant figures, or to decimal places (sums and offsets). */
export type Precision = { sigFigs: number } | { decimals: number }

/**
 * A rounded number ready to show and to copy. `display` uses the site's style
 * (thin-space groups, a real minus, × 10ⁿ); `copy` is plain for spreadsheets
 * and calculators (no groups, "-" and "e"), with "." as the decimal separator.
 */
export type Formatted = { display: string; copy: string; value: number }

const THIN_SPACE = " "
const SUPERSCRIPT: Record<string, string> = {
  "-": "⁻",
  "0": "⁰",
  "1": "¹",
  "2": "²",
  "3": "³",
  "4": "⁴",
  "5": "⁵",
  "6": "⁶",
  "7": "⁷",
  "8": "⁸",
  "9": "⁹",
}

export function formatRounded(value: number, precision: Precision, scientific = false): Formatted | null {
  if (!Number.isFinite(value)) return null
  let rounded: number
  let sig: number
  if ("sigFigs" in precision) {
    sig = clamp(Math.round(precision.sigFigs), 1, MAX_SIG)
    rounded = roundToSigFigs(value, sig)
  } else {
    const decimals = clamp(precision.decimals, -20, 15)
    rounded = roundToDecimals(value, decimals)
    if (rounded === 0) return plain(0, Math.max(0, decimals))
    const magnitude = Math.floor(Math.log10(Math.abs(rounded)))
    sig = clamp(magnitude + decimals + 1, 1, MAX_SIG)
    rounded = roundToSigFigs(rounded, sig)
  }
  if (rounded === 0) return plain(0, 0)
  const magnitude = Math.floor(Math.log10(Math.abs(rounded)))
  const abs = Math.abs(rounded)
  if (scientific || abs >= 1e15 || abs < 1e-6) return exponential(rounded, sig)
  return plain(rounded, Math.max(0, sig - 1 - magnitude))
}

function plain(value: number, decimals: number): Formatted {
  const fixed = Math.abs(value).toFixed(Math.min(decimals, 20))
  const [int, frac] = fixed.split(".")
  const sign = value < 0 ? "-" : ""
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, THIN_SPACE)
  return {
    value,
    display: `${sign ? "−" : ""}${grouped}${frac ? `.${frac}` : ""}`,
    copy: `${sign}${fixed}`,
  }
}

function exponential(value: number, sigFigs: number): Formatted {
  const [mantissa, exp] = value.toExponential(sigFigs - 1).split("e")
  const exponent = String(Number(exp))
  const superscript = [...exponent].map((ch) => SUPERSCRIPT[ch] ?? ch).join("")
  return {
    value,
    display: `${mantissa.replace("-", "−")} × 10${superscript}`,
    copy: `${mantissa}e${exponent}`,
  }
}

/** The copy string with a comma decimal separator when asked for ("1,5" for Czech spreadsheets). */
export function withDecimalComma(copy: string, comma: boolean): string {
  return comma ? copy.replace(".", ",") : copy
}

/** 70.1 in → "5 ft 10.1 in"; inches rounded to `decimals` places, carrying 12 in into a foot. */
export function formatFeetInches(totalInches: number, decimals = 0): string | null {
  if (!Number.isFinite(totalInches) || totalInches < 0) return null
  const rounded = roundToDecimals(totalInches, decimals)
  let feet = Math.floor(rounded / 12)
  let inches = roundToDecimals(rounded - feet * 12, decimals)
  if (inches >= 12) {
    feet += 1
    inches = roundToDecimals(inches - 12, decimals)
  }
  return `${feet} ft ${inches.toFixed(Math.max(0, decimals))} in`
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n))
}

/* ------------------------------------------------------------------ */
/* Everyday US/UK ↔ metric pairs                                      */
/* ------------------------------------------------------------------ */

export type EverydayPair = { category: CategoryId; from: string; to: string }

/** For visitors used to (or reading) US/UK units: one number, read both ways. */
export const EVERYDAY_FROM_US: EverydayPair[] = [
  { category: "temperature", from: "f", to: "c" },
  { category: "length", from: "mi", to: "km" },
  { category: "speed", from: "mph", to: "kmh" },
  { category: "length", from: "ft", to: "m" },
  { category: "length", from: "in", to: "cm" },
  { category: "mass", from: "lb", to: "kg" },
  { category: "mass", from: "oz", to: "g" },
  { category: "mass", from: "st", to: "kg" },
  { category: "volume", from: "gal-us", to: "l" },
  { category: "volume", from: "floz-us", to: "ml" },
  { category: "cooking", from: "cup-us", to: "ml" },
  { category: "fuel", from: "mpg-us", to: "l100km" },
]

export const EVERYDAY_TO_US: EverydayPair[] = [
  { category: "temperature", from: "c", to: "f" },
  { category: "length", from: "km", to: "mi" },
  { category: "speed", from: "kmh", to: "mph" },
  { category: "length", from: "cm", to: "in" },
  { category: "length", from: "m", to: "ft" },
  { category: "mass", from: "kg", to: "lb" },
  { category: "mass", from: "g", to: "oz" },
  { category: "volume", from: "l", to: "gal-us" },
  { category: "volume", from: "ml", to: "floz-us" },
  { category: "fuel", from: "l100km", to: "mpg-us" },
]
