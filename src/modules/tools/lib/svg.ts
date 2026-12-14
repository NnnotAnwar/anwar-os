/**
 * Pure helpers for the SVG optimizer: the options the page offers, the svgo
 * config they turn into, a wrapper that never throws, byte sizes, file names
 * and data URIs. svgo itself is passed in (the worker loads its browser build),
 * so nothing here pulls the ~190 KB library into the page bundle.
 */

export type SvgOptions = {
  /** Digits after the decimal point, 0–5. */
  precision: number
  /** Run the plugins again until the file stops shrinking. */
  multipass: boolean
  /** Comments, <metadata>, editor namespaces (Inkscape, Illustrator…), the XML declaration and doctype. */
  removeMetadata: boolean
  /** Elements that can't be seen: display="none", zero size, opacity 0. */
  removeHidden: boolean
  /** <rect>, <line>, <polygon>… become <path> when that's shorter. */
  shapesToPaths: boolean
  /** Neighbouring paths with the same style become one path. */
  mergePaths: boolean
  /** Rename IDs to a, b, c… and drop unused ones. */
  shortenIds: boolean
  /** Put the file name in front of every ID, so several inlined SVGs on one page don't clash. */
  prefixIds: boolean
  /** Drop width and height (a viewBox is added if missing) so CSS sets the size. */
  removeDimensions: boolean
  /** Drop the viewBox when it matches width and height. Breaks scaling with CSS. */
  removeViewBox: boolean
}

export const DEFAULT_OPTIONS: SvgOptions = {
  precision: 3,
  multipass: true,
  removeMetadata: true,
  removeHidden: true,
  shapesToPaths: true,
  mergePaths: true,
  shortenIds: true,
  prefixIds: false,
  removeDimensions: false,
  removeViewBox: false,
}

export const PRECISION = { min: 0, max: 5 } as const

export type ToggleKey = Exclude<keyof SvgOptions, "precision" | "multipass">

/** The plugin toggles, in the order the page lists them, with plain-English labels. */
export const TOGGLES: { key: ToggleKey; label: string; description: string }[] = [
  {
    key: "removeMetadata",
    label: "Remove comments and metadata",
    description: "Editor leftovers from Illustrator, Inkscape, Figma and Sketch, plus the XML declaration.",
  },
  { key: "removeHidden", label: "Remove hidden elements", description: "Anything with display: none, zero size or no opacity." },
  { key: "shapesToPaths", label: "Convert shapes to paths", description: "Rectangles, lines and polygons become shorter <path> elements." },
  { key: "mergePaths", label: "Merge paths", description: "Joins neighbouring paths that share the same style." },
  { key: "shortenIds", label: "Shorten IDs", description: "Renames IDs to a, b, c… and drops the ones nothing uses." },
  {
    key: "prefixIds",
    label: "Prefix IDs",
    description: "Adds the file name to every ID, so several SVGs pasted into one page don't clash.",
  },
  {
    key: "removeDimensions",
    label: "Remove width and height",
    description: "Lets CSS decide the size. Keeps (or adds) the viewBox so it still scales.",
  },
  {
    key: "removeViewBox",
    label: "Remove viewBox",
    description: "Saves a few bytes, but the SVG then can't scale: CSS sizes crop it instead. Leave off unless you're sure.",
  },
]

/** Reads stored options, keeping only known keys with the right types. */
export function parseOptions(raw: unknown): SvgOptions {
  const v = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}
  const out: SvgOptions = { ...DEFAULT_OPTIONS }
  if (typeof v.precision === "number" && Number.isInteger(v.precision)) {
    out.precision = Math.min(PRECISION.max, Math.max(PRECISION.min, v.precision))
  }
  if (typeof v.multipass === "boolean") out.multipass = v.multipass
  for (const { key } of TOGGLES) {
    if (typeof v[key] === "boolean") out[key] = v[key]
  }
  return out
}

/** A safe ID prefix from a file name: "My Logo.svg" → "my-logo". */
export function idPrefix(name: string): string {
  const base = baseName(name)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (!base) return "svg"
  return /^[a-z_]/.test(base) ? base : `svg-${base}`
}

// svgo's config types aren't imported here (they'd bring the Node build's typings
// into the page); this is the subset used.
type PluginConfig = string | { name: string; params?: Record<string, unknown> }
export type SvgoConfig = { multipass: boolean; floatPrecision: number; plugins: PluginConfig[]; js2svg: { pretty: false } }
export type SvgoOptimize = (input: string, config: SvgoConfig) => { data: string }

/** The svgo config for these options: preset-default with the switched-off plugins overridden. */
export function buildConfig(options: SvgOptions, name = "image.svg"): SvgoConfig {
  const off: Record<string, false> = {}
  if (!options.removeMetadata) {
    for (const p of ["removeComments", "removeMetadata", "removeEditorsNSData", "removeXMLProcInst", "removeDoctype"]) off[p] = false
  }
  if (!options.removeHidden) off.removeHiddenElems = false
  if (!options.shapesToPaths) off.convertShapeToPath = false
  if (!options.mergePaths) off.mergePaths = false
  if (!options.shortenIds) off.cleanupIds = false

  const plugins: PluginConfig[] = [{ name: "preset-default", params: { overrides: off } }]
  // After cleanupIds, so the short IDs get the prefix. removeDimensions before
  // removeViewBox: with no width/height left, removeViewBox can't drop it.
  if (options.prefixIds) plugins.push({ name: "prefixIds", params: { prefix: idPrefix(name), delim: "-" } })
  if (options.removeDimensions) plugins.push("removeDimensions")
  if (options.removeViewBox) plugins.push("removeViewBox")

  return { multipass: options.multipass, floatPrecision: options.precision, plugins, js2svg: { pretty: false } }
}

export type OptimizeResult =
  | { ok: true; data: string; before: number; after: number }
  | { ok: false; error: string }

/** Runs svgo and turns every failure into a readable message instead of throwing. */
export function optimizeSvg(optimize: SvgoOptimize, input: string, options: SvgOptions, name?: string): OptimizeResult {
  if (!input.trim()) return { ok: false, error: "Paste SVG markup or choose a file." }
  let data: string
  try {
    data = optimize(input, buildConfig(options, name)).data
  } catch (error) {
    return { ok: false, error: describeError(error) }
  }
  if (!hasSvgRoot(data)) {
    return { ok: false, error: "This isn't an SVG: the markup has no <svg> root element." }
  }
  return { ok: true, data, before: byteLength(input), after: byteLength(data) }
}

/** Is the first element (after any XML declaration, comments and doctype) <svg>? */
function hasSvgRoot(markup: string): boolean {
  const body = markup.replace(/^(?:\s+|<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?\s*>)*/i, "")
  return /^<(?:[\w-]+:)?svg[\s>/]/.test(body)
}

function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { reason?: unknown; line?: unknown; column?: unknown; message?: unknown }
    if (typeof e.reason === "string" && typeof e.line === "number") {
      return `Line ${e.line}${typeof e.column === "number" ? `, column ${e.column}` : ""}: ${e.reason}`
    }
    if (typeof e.message === "string" && e.message) return e.message
  }
  return "Couldn't optimize this SVG."
}

const encoder = new TextEncoder()
/** Size in bytes as UTF-8, which is what the file on disk weighs. */
export function byteLength(text: string): number {
  return encoder.encode(text).length
}

function baseName(name: string): string {
  const trimmed = name.trim().replace(/^.*[\\/]/, "")
  return trimmed.replace(/(\.min)?\.svgz?$/i, "")
}

/** "logo.svg" → "logo.min.svg"; a nameless paste → "image.min.svg". */
export function minName(name: string): string {
  return `${baseName(name) || "image"}.min.svg`
}

/** Is this file worth reading as SVG? By type, or by extension when the browser gives none. */
export function isSvgFile(file: { name: string; type: string }): boolean {
  return file.type === "image/svg+xml" || /\.svg$/i.test(file.name)
}

/**
 * A compact, URL-encoded data URI (smaller than base64 for SVG). Only the
 * characters that must be escaped are; double quotes become single quotes when
 * that can't change the content, so it drops straight into url("…").
 */
export function svgDataUri(svg: string): string {
  let text = svg.trim()
  // Swapping quotes is safe when the markup has no ' at all and every " sits inside a tag (an attribute delimiter).
  if (!text.includes("'") && !/>[^<]*"/.test(text)) text = text.replaceAll('"', "'")
  const encoded = encodeURIComponent(text)
    .replace(/%20/g, " ")
    .replace(/%3D/g, "=")
    .replace(/%3A/g, ":")
    .replace(/%2F/g, "/")
    .replace(/%2C/g, ",")
    .replace(/%3B/g, ";")
  return `data:image/svg+xml,${encoded}`
}

/** The data URI as a CSS declaration. */
export function cssBackground(svg: string): string {
  return `background-image: url("${svgDataUri(svg)}");`
}
