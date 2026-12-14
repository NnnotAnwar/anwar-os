import { optimize } from "svgo/browser"
import { describe, expect, it } from "vitest"
import {
  buildConfig,
  byteLength,
  cssBackground,
  DEFAULT_OPTIONS,
  idPrefix,
  isSvgFile,
  minName,
  optimizeSvg,
  parseOptions,
  svgDataUri,
  type SvgoOptimize,
} from "./svg"

const run = optimize as unknown as SvgoOptimize

const EDITOR_SVG = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: Adobe Illustrator 27.0 -->
<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50">
  <metadata><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata>
  <title>Logo</title>
  <rect x="10" y="10" width="30" height="20" fill="#ff0000"/>
  <circle cx="70.123456" cy="25.987654" r="10.555555" fill="#0000ff"/>
</svg>`

function ok(result: ReturnType<typeof optimizeSvg>) {
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`)
  return result
}

describe("optimizeSvg", () => {
  it("removes comments, metadata and the XML declaration, and shrinks the file", () => {
    const r = ok(optimizeSvg(run, EDITOR_SVG, DEFAULT_OPTIONS))
    expect(r.data).not.toContain("<!--")
    expect(r.data).not.toContain("<metadata")
    expect(r.data).not.toContain("<?xml")
    expect(r.data.startsWith("<svg")).toBe(true)
    expect(r.after).toBeLessThan(r.before)
    expect(r.before).toBe(byteLength(EDITOR_SVG))
    expect(r.after).toBe(byteLength(r.data))
  })

  it("keeps comments and metadata when that option is off", () => {
    const r = ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, removeMetadata: false }))
    expect(r.data).toContain("<!--")
    expect(r.data).toContain("<metadata")
  })

  it("keeps the viewBox by default and removes it only when asked", () => {
    expect(ok(optimizeSvg(run, EDITOR_SVG, DEFAULT_OPTIONS)).data).toContain('viewBox="0 0 100 50"')
    expect(ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, removeViewBox: true })).data).not.toContain("viewBox")
  })

  it("keeps the viewBox when width and height are removed", () => {
    const data = ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, removeDimensions: true, removeViewBox: true })).data
    expect(data).toContain('viewBox="0 0 100 50"')
    expect(data).not.toMatch(/\swidth="100"/)
  })

  it("rounds numbers to the chosen precision", () => {
    const three = ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, precision: 3 })).data
    expect(three).toContain("70.123")
    expect(three).not.toContain("70.1234")
    const one = ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, precision: 1 })).data
    expect(one).toContain("70.1")
    expect(one).not.toContain("70.12")
    const zero = ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, precision: 0 })).data
    expect(zero).not.toContain("70.1")
  })

  it("converts shapes to paths only when the option is on", () => {
    expect(ok(optimizeSvg(run, EDITOR_SVG, DEFAULT_OPTIONS)).data).not.toContain("<rect")
    expect(ok(optimizeSvg(run, EDITOR_SVG, { ...DEFAULT_OPTIONS, shapesToPaths: false })).data).toContain("<rect")
  })

  it("prefixes IDs with the file name", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="grad"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="10" height="10" fill="url(#grad)"/></svg>`
    const data = ok(optimizeSvg(run, svg, { ...DEFAULT_OPTIONS, prefixIds: true }, "My Logo.svg")).data
    expect(data).toMatch(/id="my-logo-\w+"/)
    expect(data).toMatch(/url\(#my-logo-\w+\)/)
  })

  it("returns svgo's parse error with the line and column", () => {
    const r = optimizeSvg(run, '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>', DEFAULT_OPTIONS)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/^Line 1, column \d+: /)
  })

  it("rejects empty input and markup without an <svg> root", () => {
    expect(optimizeSvg(run, "   ", DEFAULT_OPTIONS)).toEqual({ ok: false, error: expect.stringContaining("Paste SVG") })
    const notSvg = optimizeSvg(run, "<html><body>hi</body></html>", DEFAULT_OPTIONS)
    expect(notSvg.ok).toBe(false)
    const text = optimizeSvg(run, "just some text", DEFAULT_OPTIONS)
    expect(text.ok).toBe(false)
  })
})

describe("buildConfig", () => {
  it("uses preset-default with nothing overridden by default", () => {
    const config = buildConfig(DEFAULT_OPTIONS)
    expect(config.plugins).toEqual([{ name: "preset-default", params: { overrides: {} } }])
    expect(config.floatPrecision).toBe(3)
    expect(config.multipass).toBe(true)
  })

  it("adds prefixIds after the preset", () => {
    const config = buildConfig({ ...DEFAULT_OPTIONS, prefixIds: true }, "icon.svg")
    expect(config.plugins[1]).toEqual({ name: "prefixIds", params: { prefix: "icon", delim: "-" } })
  })
})

describe("parseOptions", () => {
  it("falls back to defaults for junk and clamps precision", () => {
    expect(parseOptions(null)).toEqual(DEFAULT_OPTIONS)
    expect(parseOptions("x")).toEqual(DEFAULT_OPTIONS)
    expect(parseOptions({ precision: 9, multipass: "yes", removeViewBox: true, extra: 1 })).toEqual({
      ...DEFAULT_OPTIONS,
      precision: 5,
      removeViewBox: true,
    })
    expect(parseOptions({ precision: 1.5 }).precision).toBe(DEFAULT_OPTIONS.precision)
  })
})

describe("names", () => {
  it("makes .min.svg names", () => {
    expect(minName("logo.svg")).toBe("logo.min.svg")
    expect(minName("logo.min.svg")).toBe("logo.min.svg")
    expect(minName("Logo.SVG")).toBe("Logo.min.svg")
    expect(minName("")).toBe("image.min.svg")
  })

  it("makes safe ID prefixes", () => {
    expect(idPrefix("My Logo.svg")).toBe("my-logo")
    expect(idPrefix("2024 icon.svg")).toBe("svg-2024-icon")
    expect(idPrefix("ü.svg")).toBe("svg")
  })

  it("recognises SVG files by type or extension", () => {
    expect(isSvgFile({ name: "a.svg", type: "" })).toBe(true)
    expect(isSvgFile({ name: "a", type: "image/svg+xml" })).toBe(true)
    expect(isSvgFile({ name: "a.png", type: "image/png" })).toBe(false)
  })
})

describe("data URIs", () => {
  it("encodes compactly and swaps quotes when safe", () => {
    const uri = svgDataUri('<svg xmlns="http://www.w3.org/2000/svg"><path fill="#f00" d="M0 0h1v1z"/></svg>')
    expect(uri).toBe("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill='%23f00' d='M0 0h1v1z'/%3E%3C/svg%3E")
  })

  it("keeps double quotes (encoded) when the markup has single quotes", () => {
    const uri = svgDataUri(`<svg xmlns="http://www.w3.org/2000/svg" style="font-family:'A'"/>`)
    expect(uri).toContain("%22")
    expect(decodeURIComponent(uri.slice("data:image/svg+xml,".length))).toBe(
      `<svg xmlns="http://www.w3.org/2000/svg" style="font-family:'A'"/>`,
    )
  })

  it("keeps double quotes in text content", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg"><text>"hi"</text></svg>`
    expect(decodeURIComponent(svgDataUri(svg).slice("data:image/svg+xml,".length))).toBe(svg)
  })

  it("wraps it in a CSS declaration", () => {
    expect(cssBackground("<svg/>")).toBe(`background-image: url("data:image/svg+xml,%3Csvg/%3E");`)
  })
})
