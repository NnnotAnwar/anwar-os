// Small pure helpers for reading images on the server without a canvas: the
// size of an image from its header, and a scanned PDF page's decoded pixels
// turned into a greyscale PGM the OCR engine reads.

/** Width and height from a PNG, JPEG, GIF or WebP header; null when unknown. */
export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ascii = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n))
  try {
    // PNG: signature, then the IHDR chunk.
    if (bytes.length >= 24 && bytes[0] === 0x89 && ascii(1, 3) === "PNG") {
      return { width: view.getUint32(16), height: view.getUint32(20) }
    }
    // GIF: logical screen size.
    if (bytes.length >= 10 && ascii(0, 3) === "GIF") {
      return { width: view.getUint16(6, true), height: view.getUint16(8, true) }
    }
    // WebP: VP8 (lossy), VP8L (lossless) or VP8X (extended).
    if (bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
      const chunk = ascii(12, 4)
      if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
      if (chunk === "VP8L") {
        const b = view.getUint32(21, true)
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }
      }
      if (chunk === "VP8X") {
        const w = bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16)
        const h = bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16)
        return { width: w + 1, height: h + 1 }
      }
      return null
    }
    // JPEG: walk the segments to the first start-of-frame.
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let at = 2
      while (at + 9 < bytes.length) {
        if (bytes[at] !== 0xff) return null
        const marker = bytes[at + 1]!
        if (marker === 0xff) {
          at++
          continue
        }
        const length = view.getUint16(at + 2)
        const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc
        if (isFrame) return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) }
        at += 2 + length
      }
    }
  } catch {
    // A truncated header: unknown size.
  }
  return null
}

/** Decoded image data as pdf.js hands it over (ImageKind: 1 = 1-bit grey, 2 = RGB, 3 = RGBA). */
export type DecodedImage = { width: number; height: number; kind: number; data: Uint8Array | Uint8ClampedArray }

/** One byte of grey per pixel, or null for a kind this doesn't know. 1-bit images: a set bit is white. */
export function toGrey(image: DecodedImage): Uint8Array | null {
  const { width, height, kind, data } = image
  const px = width * height
  const grey = new Uint8Array(px)
  if (kind === 1) {
    const rowBytes = Math.ceil(width / 8)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const byte = data[y * rowBytes + (x >> 3)] ?? 0xff
        grey[y * width + x] = byte & (0x80 >> (x & 7)) ? 255 : 0
      }
    }
    return grey
  }
  const channels = kind === 2 ? 3 : kind === 3 ? 4 : 0
  if (!channels || data.length < px * channels) return null
  for (let p = 0, i = 0; p < px; p++, i += channels) {
    // Rec. 601 luma, in integers.
    grey[p] = (data[i]! * 77 + data[i + 1]! * 150 + data[i + 2]! * 29) >> 8
  }
  return grey
}

/** Turns a greyscale image clockwise by 90, 180 or 270 degrees (a PDF page's /Rotate). */
export function rotateGrey(grey: Uint8Array, width: number, height: number, degrees: number) {
  const turn = ((degrees % 360) + 360) % 360
  if (turn === 0) return { grey, width, height }
  const out = new Uint8Array(grey.length)
  if (turn === 180) {
    for (let i = 0; i < grey.length; i++) out[i] = grey[grey.length - 1 - i]!
    return { grey: out, width, height }
  }
  // 90 / 270: the new image is height × width.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = grey[y * width + x]!
      if (turn === 90) out[x * height + (height - 1 - y)] = v
      else out[(width - 1 - x) * height + y] = v
    }
  }
  return { grey: out, width: height, height: width }
}

/** A binary greyscale PGM (P5): a header and the pixels, which Leptonica (inside Tesseract) reads. */
export function toPgm(grey: Uint8Array, width: number, height: number): Uint8Array {
  const header = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`)
  const out = new Uint8Array(header.length + grey.length)
  out.set(header, 0)
  out.set(grey, header.length)
  return out
}
