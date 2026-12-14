import { describe, expect, it } from "vitest"
import {
  composite,
  contrastRatio,
  formatColor,
  formatRatio,
  parseColor,
  relativeLuminance,
  suggestFix,
  toHex,
  verdict,
  WHITE,
  type Rgba,
} from "./contrast"

const color = (text: string): Rgba => {
  const parsed = parseColor(text)
  if (!parsed) throw new Error(`expected ${text} to parse`)
  return parsed.color
}
const BLACK = color("#000")

describe("relativeLuminance / contrastRatio", () => {
  it("knows the extremes", () => {
    expect(relativeLuminance(WHITE)).toBeCloseTo(1, 10)
    expect(relativeLuminance(BLACK)).toBe(0)
    expect(contrastRatio(BLACK, WHITE)).toBeCloseTo(21, 10)
    expect(contrastRatio(WHITE, BLACK)).toBeCloseTo(21, 10)
    expect(contrastRatio(WHITE, WHITE)).toBe(1)
  })

  it("matches known pairs", () => {
    expect(contrastRatio(color("#777"), WHITE)).toBeCloseTo(4.48, 2)
    expect(contrastRatio(color("#767676"), WHITE)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(color("#777777"), WHITE)).toBeLessThan(4.5)
    expect(contrastRatio(color("#4f46e5"), WHITE)).toBeCloseTo(6.29, 2)
    expect(relativeLuminance(color("red"))).toBeCloseTo(0.2126, 4)
  })

  it("truncates the displayed ratio so a near miss never reads as a pass", () => {
    expect(formatRatio(contrastRatio(color("#777"), WHITE))).toBe("4.47")
    expect(formatRatio(4.4999)).toBe("4.49")
    expect(formatRatio(contrastRatio(BLACK, WHITE))).toBe("21")
    expect(formatRatio(1)).toBe("1")
  })

  it("gives a verdict", () => {
    expect(verdict(21)).toMatch(/AAA/)
    expect(verdict(5)).toMatch(/AA for all/)
    expect(verdict(3.2)).toMatch(/Large/)
    expect(verdict(2)).toMatch(/Fails/)
  })
})

describe("parseColor", () => {
  it("reads hex with and without #, short and long, with alpha", () => {
    expect(color("#fff")).toEqual(WHITE)
    expect(color("4F46E5")).toEqual(color("#4f46e5"))
    expect(color("#0008").alpha).toBeCloseTo(0.533, 3)
    expect(color("#00000080").alpha).toBeCloseTo(0.502, 3)
  })

  it("reads functional and named syntaxes", () => {
    expect(toHex(color("rgb(79 70 229)"))).toBe("#4f46e5")
    expect(toHex(color("rgb(79, 70, 229)"))).toBe("#4f46e5")
    expect(toHex(color("hsl(0 100% 50%)"))).toBe("#ff0000")
    expect(toHex(color("hwb(120 0% 0%)"))).toBe("#00ff00")
    expect(toHex(color("RebeccaPurple"))).toBe("#663399")
    expect(toHex(color("oklch(62.8% 0.2577 29.23)"))).toBe("#ff0000")
    expect(color("rgb(0 0 0 / 50%)").alpha).toBe(0.5)
    expect(color("transparent").alpha).toBe(0)
  })

  it("maps colours outside sRGB and says so", () => {
    const wide = parseColor("oklch(70% 0.4 150)")
    expect(wide?.mapped).toBe(true)
    for (const ch of [wide!.color.r, wide!.color.g, wide!.color.b]) {
      expect(ch).toBeGreaterThanOrEqual(0)
      expect(ch).toBeLessThanOrEqual(1)
    }
    expect(parseColor("#123456")?.mapped).toBe(false)
  })

  it("rejects what isn't a colour", () => {
    for (const bad of ["", "  ", "#12", "#12345", "notacolor", "rgb(1 2)", "12"]) expect(parseColor(bad)).toBeNull()
  })
})

describe("formatColor", () => {
  it("writes every syntax", () => {
    const f = formatColor(color("#4f46e5"))
    expect(f.hex).toBe("#4f46e5")
    expect(f.rgb).toBe("rgb(79 70 229)")
    expect(f.hsl).toMatch(/^hsl\(243\.\d+ 75\.\d+% 58\.\d+%\)$/)
    expect(f.oklch).toMatch(/^oklch\(51\.\d+% 0\.2\d+ 27\d\.\d+\)$/)
    expect(f.oklab).toMatch(/^oklab\(51\.\d+% /)
    expect(f.hwb).toMatch(/^hwb\(243/)
  })

  it("adds alpha and gives greys no hue", () => {
    const f = formatColor(color("rgb(0 0 0 / 50%)"))
    expect(f.hex).toBe("#00000080")
    expect(f.rgb).toBe("rgb(0 0 0 / 50%)")
    expect(formatColor(color("#777")).oklch).toMatch(/ 0 0\)$/)
  })
})

describe("composite", () => {
  it("blends in sRGB like a browser", () => {
    expect(toHex(composite(color("rgb(0 0 0 / 50%)"), WHITE))).toBe("#808080")
    expect(composite(color("#4f46e5"), WHITE)).toEqual(color("#4f46e5"))
    expect(composite(color("transparent"), color("#123456"))).toEqual(color("#123456"))
  })

  it("feeds into the ratio", () => {
    const half = composite(color("rgb(0 0 0 / 50%)"), WHITE)
    expect(contrastRatio(half, WHITE)).toBeCloseTo(3.95, 2)
  })
})

describe("suggestFix", () => {
  it("says when it already passes", () => {
    expect(suggestFix(BLACK, WHITE, 4.5).kind).toBe("passes")
  })

  it("darkens a light text on white just enough, keeping the hue", () => {
    const fg = color("#8a84f0")
    const fix = suggestFix(fg, WHITE, 4.5)
    if (fix.kind !== "fix") throw new Error("expected a fix")
    expect(fix.direction).toBe("darker")
    expect(fix.ratio).toBeGreaterThanOrEqual(4.5)
    expect(fix.ratio).toBeLessThan(4.7)
    expect(contrastRatio(fix.color, WHITE)).toBeGreaterThanOrEqual(4.5)
    expect(fix.toL).toBeLessThan(fix.fromL)
    const hueBefore = formatColor(fg).oklch.split(" ")[2]!
    const hueAfter = formatColor(fix.color).oklch.split(" ")[2]!
    expect(Math.abs(parseFloat(hueAfter) - parseFloat(hueBefore))).toBeLessThan(3)
  })

  it("lightens on a dark background", () => {
    const fix = suggestFix(color("#555"), color("#111"), 7)
    if (fix.kind !== "fix") throw new Error("expected a fix")
    expect(fix.direction).toBe("lighter")
    expect(fix.ratio).toBeGreaterThanOrEqual(7)
  })

  it("reaches AAA for the #777 grey", () => {
    const fix = suggestFix(color("#777"), WHITE, 7)
    if (fix.kind !== "fix") throw new Error("expected a fix")
    expect(fix.ratio).toBeGreaterThanOrEqual(7)
    expect(toHex(fix.color)).toMatch(/^#([0-9a-f]{2})\1\1$/)
  })

  it("keeps transparency when it can, composited over the background", () => {
    const soft = suggestFix(color("rgb(120 120 120 / 90%)"), WHITE, 4.5)
    if (soft.kind !== "fix") throw new Error("expected a fix")
    expect(soft.madeOpaque).toBe(false)
    expect(soft.color.alpha).toBe(0.9)
    expect(contrastRatio(composite(soft.color, WHITE), WHITE)).toBeGreaterThanOrEqual(4.5)
  })

  it("goes opaque when no lightness works at that transparency", () => {
    // Even black at 40% blends to #999 on white (2.85:1).
    const fix = suggestFix(color("rgb(0 0 0 / 40%)"), WHITE, 4.5)
    if (fix.kind !== "fix") throw new Error("expected a fix")
    expect(fix.madeOpaque).toBe(true)
    expect(fix.color.alpha).toBe(1)
    expect(fix.ratio).toBeGreaterThanOrEqual(4.5)
  })

  it("reports when no lightness can reach the target", () => {
    // On #777 even black (4.69) and white (4.48) fall short of 7.
    expect(suggestFix(color("#888"), color("#777"), 7).kind).toBe("unreachable")
  })
})
