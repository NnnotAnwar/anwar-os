// Pure helpers for the background remover (components/background-remover.tsx):
// scaling the model's alpha matte up to the photo, softening its edge, framing
// a CV crop from it, and laying the cut-out over a background. No DOM here.

export type Size = { width: number; height: number }
export type Rect = { x: number; y: number; width: number; height: number }
/** A single-channel image: one byte per pixel, 0 = background, 255 = person. */
export type Alpha = { data: Uint8Array | Uint8ClampedArray; width: number; height: number }
export type Rgb = { r: number; g: number; b: number }

/** Longest side of the copy the model sees (it works at ~512 px anyway). */
export const MODEL_EDGE = 1024
/** Longest side of the photo that gets cut out and saved. */
export const OUTPUT_EDGE = 2000
/** Below this the person doesn't count (for the bounding box and framing). */
const SOLID = 128

export type Shape = "original" | "square" | "portrait" | "passport"
export const SHAPES: { value: Shape; label: string; ratio: number | null; note: string }[] = [
  { value: "original", label: "Original", ratio: null, note: "The whole photo, uncropped." },
  { value: "square", label: "1:1", ratio: 1, note: "Square: profile pictures, LinkedIn, most CV templates." },
  { value: "portrait", label: "3:4", ratio: 3 / 4, note: "Portrait 3:4: the usual CV photo." },
  { value: "passport", label: "35×45", ratio: 35 / 45, note: "35 × 45 mm, the passport-photo shape used on European CVs." },
]

export type Framing = "head" | "whole"

export type Background = { kind: "transparent" } | { kind: "color"; color: string }
export const SWATCHES: { id: string; label: string; color: string | null }[] = [
  { id: "transparent", label: "Transparent", color: null },
  { id: "white", label: "White", color: "#ffffff" },
  { id: "grey", label: "Light grey", color: "#ebedf0" },
  { id: "blue", label: "Soft blue", color: "#dce8f4" },
  { id: "sage", label: "Soft green", color: "#e1ebe0" },
  { id: "sand", label: "Warm beige", color: "#f1e8dc" },
]

/** "#a0b1c2" or "#abc" → RGB; anything else → null. */
export function parseHexColor(value: string): Rgb | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())
  if (!m) return null
  const hex = m[1]!.length === 3 ? [...m[1]!].map((c) => c + c).join("") : m[1]!
  const n = Number.parseInt(hex, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

/** "IMG_2041.HEIC" → "IMG_2041-cv.png". */
export function cvFileName(name: string, extension: "png" | "jpg"): string {
  const trimmed = name.trim()
  const dot = trimmed.lastIndexOf(".")
  const base = (dot > 0 ? trimmed.slice(0, dot) : trimmed).trim() || "photo"
  return `${base}-cv.${extension}`
}

/**
 * Bilinear resize of an alpha matte (pixel centres aligned, edges clamped).
 * The model's matte is ~512 px; this lays it over the full-size photo.
 */
export function resizeAlpha(src: Alpha, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height)
  const { data, width: sw, height: sh } = src
  const fx = sw / width
  const fy = sh / height
  // Per-column source positions, computed once.
  const x0s = new Int32Array(width)
  const x1s = new Int32Array(width)
  const wxs = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    const sx = Math.min(sw - 1, Math.max(0, (x + 0.5) * fx - 0.5))
    const x0 = Math.floor(sx)
    x0s[x] = x0
    x1s[x] = Math.min(sw - 1, x0 + 1)
    wxs[x] = sx - x0
  }
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sh - 1, Math.max(0, (y + 0.5) * fy - 0.5))
    const y0 = Math.floor(sy)
    const wy = sy - y0
    const row0 = y0 * sw
    const row1 = Math.min(sh - 1, y0 + 1) * sw
    const o = y * width
    for (let x = 0; x < width; x++) {
      const wx = wxs[x]!
      const a = data[row0 + x0s[x]!]! + (data[row0 + x1s[x]!]! - data[row0 + x0s[x]!]!) * wx
      const b = data[row1 + x0s[x]!]! + (data[row1 + x1s[x]!]! - data[row1 + x0s[x]!]!) * wx
      out[o + x] = a + (b - a) * wy // Uint8ClampedArray rounds
    }
  }
  return out
}

/** One box-blur pass along rows (step 1) or columns (step = width), edges clamped. */
function boxPass(src: Uint8ClampedArray, dst: Uint8ClampedArray, lines: number, length: number, lineStep: number, step: number, r: number) {
  const size = 2 * r + 1
  for (let line = 0; line < lines; line++) {
    const base = line * lineStep
    const at = (i: number) => src[base + Math.min(length - 1, Math.max(0, i)) * step]!
    let sum = 0
    for (let i = -r; i <= r; i++) sum += at(i)
    for (let i = 0; i < length; i++) {
      dst[base + i * step] = sum / size
      sum += at(i + r + 1) - at(i - r)
    }
  }
}

/**
 * Softens the matte's edge by `radius` pixels: two box blurs each way, close
 * to a Gaussian. Radius 0 returns an unchanged copy.
 */
export function featherAlpha(alpha: Alpha, radius: number): Uint8ClampedArray {
  const { width, height } = alpha
  const out = Uint8ClampedArray.from(alpha.data)
  const r = Math.round(radius)
  if (r <= 0) return out
  const tmp = new Uint8ClampedArray(out.length)
  const half = Math.max(1, Math.round(r / 2))
  for (let pass = 0; pass < 2; pass++) {
    boxPass(out, tmp, height, width, width, 1, half)
    boxPass(tmp, out, width, height, 1, width, half)
  }
  return out
}

/** The smallest rectangle holding every solid pixel of the matte, or null if there's no person. */
export function alphaBounds(alpha: Alpha, threshold = SOLID): Rect | null {
  const { data, width, height } = alpha
  let top = -1
  let bottom = -1
  let left = width
  let right = -1
  for (let y = 0; y < height; y++) {
    const row = y * width
    let first = -1
    let last = -1
    for (let x = 0; x < width; x++) {
      if (data[row + x]! >= threshold) {
        if (first < 0) first = x
        last = x
      }
    }
    if (first < 0) continue
    if (top < 0) top = y
    bottom = y
    left = Math.min(left, first)
    right = Math.max(right, last)
  }
  if (top < 0) return null
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 }
}

/** Left/right extent and centre of mass of the solid pixels in rows [y0, y1). */
function rowsExtent(alpha: Alpha, y0: number, y1: number) {
  const { data, width, height } = alpha
  let left = width
  let right = -1
  let sumX = 0
  let count = 0
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(height, Math.ceil(y1)); y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (data[row + x]! >= SOLID) {
        if (x < left) left = x
        if (x > right) right = x
        sumX += x
        count++
      }
    }
  }
  return count === 0 ? null : { left, right: right + 1, center: sumX / count + 0.5 }
}

/** Keeps a crop inside the image: shrinks it (keeping its shape) if it's too big, then slides it in. */
export function clampCrop(rect: Rect, image: Size): Rect {
  let { x, y, width, height } = rect
  const scale = Math.min(1, image.width / width, image.height / height)
  if (scale < 1) {
    const cx = x + width / 2
    const cy = y + height / 2
    width *= scale
    height *= scale
    x = cx - width / 2
    y = cy - height / 2
  }
  x = Math.min(Math.max(0, x), image.width - width)
  y = Math.min(Math.max(0, y), image.height - height)
  return { x, y, width, height }
}

/** The biggest crop of this shape (width / height) that fits, centred. */
export function largestCrop(image: Size, ratio: number): Rect {
  const width = Math.min(image.width, image.height * ratio)
  const height = width / ratio
  return { x: (image.width - width) / 2, y: (image.height - height) / 2, width, height }
}

/** Share of the crop's height left above the head. */
export const HEADROOM = 0.1
/** The shoulders take up this share of the crop's width. */
const SHOULDERS = 0.87

/**
 * "Fit head and shoulders": a crop of this shape framed from the matte. Its
 * width follows the person's width over the rows it will show (so arms or a
 * desk further down don't widen it), it's centred on the head, and there's a
 * little headroom above the hair. Falls back to the largest centred crop
 * when there's no person. `alpha` may be smaller than `image` (the model's
 * matte); the result is in image pixels.
 */
export function headCrop(alpha: Alpha, image: Size, ratio: number): Rect {
  const bounds = alphaBounds(alpha)
  if (!bounds) return largestCrop(image, ratio)
  // Work in matte pixels, scale at the end. Grow from the top of the head:
  // measure the person's width over the rows the crop would show, size the
  // crop from that, and repeat until it stops growing. Starting small keeps
  // wide things further down out of the measurement.
  let height = Math.max(2, bounds.height * 0.1)
  let width = height * ratio
  for (let i = 0; i < 12; i++) {
    const shown = rowsExtent(alpha, bounds.y, bounds.y + height * (1 - HEADROOM))
    if (!shown) break
    const next = (shown.right - shown.left) / SHOULDERS
    if (next <= width + 0.5) break
    width = next
    height = width / ratio
  }
  const head = rowsExtent(alpha, bounds.y, bounds.y + Math.max(1, height * 0.25)) ?? rowsExtent(alpha, bounds.y, bounds.y + 1)!
  const sx = image.width / alpha.width
  const sy = image.height / alpha.height
  // Too big for the photo: shrink, keeping the headroom above the hair.
  let w = width * sx
  let h = w / ratio
  const fit = Math.min(1, image.width / w, image.height / h)
  w *= fit
  h *= fit
  return clampCrop({ x: head.center * sx - w / 2, y: bounds.y * sy - h * HEADROOM, width: w, height: h }, image)
}

/** Moves the crop by a share of its own size (dx, dy in -1…1), staying inside the image. */
export function nudgeCrop(rect: Rect, dx: number, dy: number, image: Size): Rect {
  return clampCrop({ ...rect, x: rect.x + dx * rect.width, y: rect.y + dy * rect.height }, image)
}

/** Smallest crop allowed, in pixels along its shorter side. */
export const MIN_CROP = 64

/** Zooms around the crop's centre: factor < 1 zooms in (smaller crop), > 1 out. */
export function zoomCrop(rect: Rect, factor: number, image: Size): Rect {
  const short = Math.min(rect.width, rect.height)
  const f = Math.max(factor, MIN_CROP / short)
  const width = rect.width * f
  const height = rect.height * f
  const cx = rect.x + rect.width / 2
  const cy = rect.y + rect.height / 2
  return clampCrop({ x: cx - width / 2, y: cy - height / 2, width, height }, image)
}

/** Whole pixels for drawing: rounded, at least 1×1, inside the image. */
export function pixelCrop(rect: Rect, image: Size): Rect {
  const x = Math.min(image.width - 1, Math.max(0, Math.round(rect.x)))
  const y = Math.min(image.height - 1, Math.max(0, Math.round(rect.y)))
  return {
    x,
    y,
    width: Math.max(1, Math.min(image.width - x, Math.round(rect.width))),
    height: Math.max(1, Math.min(image.height - y, Math.round(rect.height))),
  }
}

/**
 * Cuts `crop` out of the photo (RGBA, `size`) and applies the matte. With a
 * background colour the result is opaque: each pixel is
 * photo × alpha + background × (1 − alpha). Without one, the photo's colour
 * is kept and the matte becomes its alpha (a transparent PNG).
 */
export function composite(rgba: Uint8ClampedArray, alpha: Uint8ClampedArray, size: Size, crop: Rect, background: Rgb | null): Uint8ClampedArray<ArrayBuffer> {
  const { x: cx, y: cy, width, height } = pixelCrop(crop, size)
  const out = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) {
    const srcRow = (cy + y) * size.width + cx
    const outRow = y * width
    for (let x = 0; x < width; x++) {
      const s = srcRow + x
      const i = (outRow + x) * 4
      const a = alpha[s]!
      const p = s * 4
      if (!background) {
        out[i] = rgba[p]!
        out[i + 1] = rgba[p + 1]!
        out[i + 2] = rgba[p + 2]!
        out[i + 3] = a
      } else {
        const k = a / 255
        out[i] = rgba[p]! * k + background.r * (1 - k)
        out[i + 1] = rgba[p + 1]! * k + background.g * (1 - k)
        out[i + 2] = rgba[p + 2]! * k + background.b * (1 - k)
        out[i + 3] = 255
      }
    }
  }
  return out
}
