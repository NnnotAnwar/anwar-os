/**
 * Colour contrast maths for the contrast checker: parsing any CSS colour,
 * WCAG 2.x relative luminance and contrast ratio, alpha compositing and a
 * lightness-only "fix" search in OKLCH. Parsing and colour-space conversion use
 * culori's tree-shakable API; the WCAG formulas are written out here so the
 * thresholds and rounding are explicit.
 */
import {
  converter,
  displayable,
  modeHsl,
  modeHwb,
  modeOklab,
  modeOklch,
  modeRgb,
  parse,
  toGamut,
  // Not a React hook: culori registers a colour space. Renamed so the hooks lint rule leaves it alone.
  useMode as registerMode,
} from "culori/fn"

registerMode(modeRgb)
registerMode(modeHsl)
registerMode(modeHwb)
registerMode(modeOklab)
registerMode(modeOklch)

const toRgb = converter("rgb")
const toHsl = converter("hsl")
const toHwb = converter("hwb")
const toOklab = converter("oklab")
const toOklch = converter("oklch")
const mapToSrgb = toGamut("rgb", "oklch")

/** An sRGB colour, channels 0–1 (already on the 8-bit grid), alpha 0–1. */
export type Rgba = { r: number; g: number; b: number; alpha: number }

export type ParsedColor = {
  color: Rgba
  /** The input was outside sRGB (e.g. a wide oklch()) and was mapped to the nearest displayable colour. */
  mapped: boolean
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n))
/** Snaps a 0–1 channel to the 8-bit grid a browser actually paints. */
const quantize = (n: number) => Math.round(clamp01(n) * 255) / 255
const roundAlpha = (n: number) => Math.round(clamp01(n) * 1000) / 1000

/**
 * Reads a CSS colour: hex (with or without "#"), rgb(), hsl(), hwb(), oklab(),
 * oklch(), named colours and "transparent". Returns null when it isn't one.
 */
export function parseColor(input: string): ParsedColor | null {
  let text = input.trim()
  if (!text) return null
  if (/^[0-9a-f]{3,8}$/i.test(text) && [3, 4, 6, 8].includes(text.length)) text = `#${text}`
  const parsed = parse(text.toLowerCase())
  if (!parsed) return null
  const mapped = !displayable(parsed)
  const rgb = mapped ? mapToSrgb(parsed) : toRgb(parsed)
  if (!rgb) return null
  const channels = [rgb.r, rgb.g, rgb.b].map((n) => (Number.isFinite(n) ? n : 0))
  return {
    color: {
      r: quantize(channels[0]!),
      g: quantize(channels[1]!),
      b: quantize(channels[2]!),
      alpha: roundAlpha(parsed.alpha ?? 1),
    },
    mapped,
  }
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

/** WCAG 2.x relative luminance of an opaque sRGB colour (alpha is ignored). */
export function relativeLuminance(c: Pick<Rgba, "r" | "g" | "b">): number {
  return 0.2126 * linear(c.r) + 0.7152 * linear(c.g) + 0.0722 * linear(c.b)
}

/** WCAG 2.x contrast ratio, 1–21. Order doesn't matter. */
export function contrastRatio(a: Pick<Rgba, "r" | "g" | "b">, b: Pick<Rgba, "r" | "g" | "b">): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}

/**
 * Paints `top` over an opaque `bottom` the way a browser does (source-over in
 * gamma-encoded sRGB) and returns an opaque colour on the 8-bit grid.
 */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const a = top.alpha
  const mix = (t: number, b: number) => quantize(t * a + b * (1 - a))
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), alpha: 1 }
}

export const WHITE: Rgba = { r: 1, g: 1, b: 1, alpha: 1 }

/** A ratio for display: truncated (never rounded up), so 4.499 shows as 4.49 and doesn't look like a pass. */
export function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 100 + 1e-9) / 100).toFixed(2).replace(/\.?0+$/, "")
}

export type Criterion = { key: string; label: string; detail: string; min: number }

/** The WCAG 2.x thresholds the checker grades against. */
export const CRITERIA: Criterion[] = [
  { key: "aa", label: "AA normal text", detail: "1.4.3, under 24px (19px bold)", min: 4.5 },
  { key: "aa-large", label: "AA large text", detail: "1.4.3, 24px+ or 19px+ bold", min: 3 },
  { key: "aaa", label: "AAA normal text", detail: "1.4.6", min: 7 },
  { key: "aaa-large", label: "AAA large text", detail: "1.4.6, 24px+ or 19px+ bold", min: 4.5 },
  { key: "ui", label: "UI components & icons", detail: "1.4.11 non-text contrast", min: 3 },
]

/** A one-line verdict for the headline. */
export function verdict(ratio: number): string {
  if (ratio >= 7) return "Passes AAA for all text"
  if (ratio >= 4.5) return "Passes AA for all text"
  if (ratio >= 3) return "Large text and UI only"
  return "Fails for text and UI"
}

const hex2 = (n: number) =>
  Math.round(clamp01(n) * 255)
    .toString(16)
    .padStart(2, "0")

/** #rrggbb, or #rrggbbaa when the colour isn't opaque. */
export function toHex(c: Rgba): string {
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}${c.alpha < 1 ? hex2(c.alpha) : ""}`
}

/** Trims a number to `digits` decimals without trailing zeros. */
function num(n: number | undefined, digits: number): string {
  if (n === undefined || !Number.isFinite(n)) return "0"
  const fixed = n.toFixed(digits)
  const trimmed = fixed.includes(".") ? fixed.replace(/\.?0+$/, "") : fixed
  return trimmed === "-0" ? "0" : trimmed
}

const pct = (n: number | undefined, digits = 1) => `${num((n ?? 0) * 100, digits)}%`
const alphaPart = (c: Rgba) => (c.alpha < 1 ? ` / ${num(c.alpha * 100, 1)}%` : "")

export type FormatKey = "hex" | "rgb" | "hsl" | "hwb" | "oklch" | "oklab"

export const FORMAT_LABELS: Record<FormatKey, string> = {
  hex: "HEX",
  rgb: "RGB",
  hsl: "HSL",
  hwb: "HWB",
  oklch: "OKLCH",
  oklab: "OKLab",
}

/** The colour written in each CSS syntax (modern space-separated forms). */
export function formatColor(c: Rgba): Record<FormatKey, string> {
  const rgb = { mode: "rgb" as const, r: c.r, g: c.g, b: c.b }
  const hsl = toHsl(rgb)
  const hwb = toHwb(rgb)
  const lab = toOklab(rgb)
  const lch = toOklch(rgb)
  // Greys have no hue; culori leaves it undefined and so does "0" in CSS terms.
  const grey = (lch.c ?? 0) < 0.0005
  return {
    hex: toHex(c),
    rgb: `rgb(${Math.round(c.r * 255)} ${Math.round(c.g * 255)} ${Math.round(c.b * 255)}${alphaPart(c)})`,
    hsl: `hsl(${num(hsl.h, 1)} ${pct(hsl.s)} ${pct(hsl.l)}${alphaPart(c)})`,
    hwb: `hwb(${num(hwb.h, 1)} ${pct(hwb.w)} ${pct(hwb.b)}${alphaPart(c)})`,
    oklch: `oklch(${pct(lch.l, 2)} ${grey ? "0" : num(lch.c, 4)} ${grey ? "0" : num(lch.h, 2)}${alphaPart(c)})`,
    oklab: `oklab(${pct(lab.l, 2)} ${num(lab.a, 4)} ${num(lab.b, 4)}${alphaPart(c)})`,
  }
}

/** OKLCH lightness of a colour, 0–1. */
export function oklchLightness(c: Rgba): number {
  return toOklch({ mode: "rgb", r: c.r, g: c.g, b: c.b }).l ?? 0
}

export type Fix =
  | { kind: "passes"; ratio: number }
  | { kind: "unreachable" }
  | {
      kind: "fix"
      color: Rgba
      ratio: number
      direction: "darker" | "lighter"
      fromL: number
      toL: number
      /** The text had transparency that made the target unreachable, so the fix is opaque. */
      madeOpaque: boolean
    }

/**
 * The nearest text colour that reaches `target` against an opaque `bg` by
 * changing only OKLCH lightness: hue and chroma are kept (chroma is reduced
 * only where sRGB can't hold it). Text alpha is kept and composited over the
 * background; if no lightness works at that alpha, an opaque fix is tried.
 */
export function suggestFix(fg: Rgba, bg: Rgba, target: number): Fix {
  const ratioOf = (c: Rgba) => contrastRatio(c.alpha < 1 ? composite(c, bg) : c, bg)
  const now = ratioOf(fg)
  if (now >= target) return { kind: "passes", ratio: now }
  const kept = search(fg, bg, target, fg.alpha, ratioOf)
  if (kept) return { ...kept, madeOpaque: false }
  if (fg.alpha < 1) {
    const opaque = search(fg, bg, target, 1, ratioOf)
    if (opaque) return { ...opaque, madeOpaque: true }
  }
  return { kind: "unreachable" }
}

const STEP = 0.01

function search(fg: Rgba, bg: Rgba, target: number, alpha: number, ratioOf: (c: Rgba) => number) {
  const base = toOklch({ mode: "rgb", r: fg.r, g: fg.g, b: fg.b })
  const l0 = base.l ?? 0
  const chroma = base.c ?? 0
  const hue = base.h ?? 0
  const at = (l: number): Rgba => {
    const rgb = mapToSrgb({ mode: "oklch", l: clamp01(l), c: chroma, h: hue })
    return { r: quantize(rgb.r), g: quantize(rgb.g), b: quantize(rgb.b), alpha }
  }
  const passes = (l: number) => ratioOf(at(l)) >= target

  let best: { l: number; direction: "darker" | "lighter" } | null = null
  for (const dir of [-1, 1] as const) {
    let prev = l0
    let found: number | null = null
    for (let i = 1; ; i++) {
      const l = clamp01(l0 + dir * i * STEP)
      if (passes(l)) {
        found = l
        break
      }
      prev = l
      if (l === 0 || l === 1) break
    }
    if (found === null) continue
    // Narrow down between the last failing step and the first passing one.
    let lo = prev
    let hi = found
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (passes(mid)) hi = mid
      else lo = mid
    }
    if (!best || Math.abs(hi - l0) < Math.abs(best.l - l0)) best = { l: hi, direction: dir < 0 ? "darker" : "lighter" }
  }
  if (!best) return null
  const color = at(best.l)
  return {
    kind: "fix" as const,
    color,
    ratio: ratioOf(color),
    direction: best.direction,
    fromL: l0,
    toL: oklchLightness(color),
  }
}
