/**
 * Pure helpers for the image converter: output sizes, file names, byte sizes
 * and savings. No DOM here, so it's unit-tested and shared by the page and the
 * encoding worker.
 */
import { formatNumber } from "./format"

export type OutputFormat = "jpeg" | "webp" | "avif" | "png"

export const FORMATS: { value: OutputFormat; label: string; mime: string; extension: string; lossy: boolean }[] = [
  { value: "jpeg", label: "JPEG", mime: "image/jpeg", extension: "jpg", lossy: true },
  { value: "webp", label: "WebP", mime: "image/webp", extension: "webp", lossy: true },
  { value: "avif", label: "AVIF", mime: "image/avif", extension: "avif", lossy: true },
  { value: "png", label: "PNG", mime: "image/png", extension: "png", lossy: false },
]

export function formatInfo(format: OutputFormat) {
  return FORMATS.find((f) => f.value === format)!
}

/**
 * Starting quality per format (0–100). AVIF's scale runs lower than JPEG's for
 * the same look, so it starts lower.
 */
export const DEFAULT_QUALITY: Record<OutputFormat, number> = { jpeg: 80, webp: 80, avif: 60, png: 100 }

/** Long-edge presets in px; null keeps the original size. */
export const SIZE_PRESETS: (number | null)[] = [1280, 1920, 2560, null]

/** Largest custom long edge we accept (browsers cap canvases around 16k–32k px). */
export const MAX_EDGE_LIMIT = 16384

/**
 * Output size for a long-edge limit, keeping the aspect ratio. Never upscales;
 * each side is at least 1 px.
 */
export function targetDimensions(width: number, height: number, maxEdge: number | null): { width: number; height: number } {
  const long = Math.max(width, height)
  if (!maxEdge || maxEdge <= 0 || long <= maxEdge) return { width, height }
  const scale = maxEdge / long
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

/** "photo.jpg" → "photo.webp". Keeps dots inside the name; a bare dotfile name stays whole. */
export function outputFileName(name: string, format: OutputFormat): string {
  const extension = formatInfo(format).extension
  const trimmed = name.trim() || "image"
  const dot = trimmed.lastIndexOf(".")
  const base = dot > 0 ? trimmed.slice(0, dot) : trimmed
  return `${base}.${extension}`
}

/** Makes names in a batch unique: "IMG.webp", "IMG (2).webp", "IMG (3).webp". Case-insensitive, like most file systems. */
export function uniqueFileNames(names: string[]): string[] {
  const taken = new Set<string>()
  return names.map((name) => {
    const dot = name.lastIndexOf(".")
    const base = dot > 0 ? name.slice(0, dot) : name
    const ext = dot > 0 ? name.slice(dot) : ""
    let candidate = name
    for (let n = 2; taken.has(candidate.toLowerCase()); n++) candidate = `${base} (${n})${ext}`
    taken.add(candidate.toLowerCase())
    return candidate
  })
}

/** 1 234 567 → "1.2 MB". Decimal units, as phones and macOS show file sizes. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes < 1000) return `${formatNumber(bytes, 0)} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1000
  let unit = 0
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000
    unit++
  }
  return `${formatNumber(value, value < 10 ? 1 : 0)} ${units[unit]}`
}

/** Percent saved going from `original` to `output` bytes; negative when the output is larger. */
export function savingsPercent(original: number, output: number): number {
  if (!(original > 0) || !Number.isFinite(output)) return 0
  return ((original - output) / original) * 100
}

/** "−62%" for smaller, "+8% larger" for bigger, "Same size" within half a percent. */
export function formatSavings(original: number, output: number): string {
  const pct = savingsPercent(original, output)
  if (Math.abs(pct) < 0.5) return "Same size"
  return pct > 0 ? `−${formatNumber(pct, 0)}%` : `+${formatNumber(-pct, 0)}% larger`
}

const KNOWN_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"]
const KNOWN_EXTENSIONS = ["jpg", "jpeg", "jfif", "png", "webp", "avif", "gif"]
const HEIC_TYPES = ["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]
const HEIC_EXTENSIONS = ["heic", "heif", "hif"]
const OTHER_IMAGE_EXTENSIONS = ["bmp", "tif", "tiff", "ico", "svg"]

/**
 * The file picker's accept list. "image/*" opens the photo library on phones;
 * iPhones then hand over a JPEG copy of HEIC photos (HEIC isn't named here).
 */
export const ACCEPT = "image/*"

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".")
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ""
}

/**
 * ok: a format every current browser decodes. heic: worth a try (Safari opens
 * it), with iPhone advice if it fails. other: some other image, worth a try.
 * unsupported: not an image.
 */
export type InputCheck = "ok" | "heic" | "other" | "unsupported"

/** Sorts files by MIME type, falling back to the extension (some pickers send an empty type). */
export function checkInput(file: { name: string; type: string }): InputCheck {
  const type = file.type.toLowerCase()
  const ext = extensionOf(file.name)
  if (HEIC_TYPES.includes(type) || HEIC_EXTENSIONS.includes(ext)) return "heic"
  if (KNOWN_TYPES.includes(type) || (!type && KNOWN_EXTENSIONS.includes(ext))) return "ok"
  if (type.startsWith("image/") || (!type && OTHER_IMAGE_EXTENSIONS.includes(ext))) return "other"
  return "unsupported"
}

/** Reads a custom long edge in px. Returns an error message or the number. */
export function parseMaxEdge(raw: string): number | string {
  const text = raw.trim().replace(/\s/g, "")
  if (!text) return "Enter a size in px"
  if (!/^\d+$/.test(text)) return "Use whole pixels"
  const value = Number(text)
  if (value < 16) return "At least 16 px"
  if (value > MAX_EDGE_LIMIT) return `At most ${formatNumber(MAX_EDGE_LIMIT, 0)} px`
  return value
}
