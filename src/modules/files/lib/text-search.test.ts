import { describe, expect, it } from "vitest"
import { imageDimensions, rotateGrey, toGrey, toPgm } from "./image-bytes"
import { cleanText, queryWords, READABLE_TYPES, textKind, textProgress, textStatusLine, toTsQuery, type FileTextState } from "./text-search"

describe("toTsQuery", () => {
  it("makes every word a required prefix", () => {
    expect(toTsQuery("nájemní smlouva")).toBe("'nájemní':* & 'smlouva':*")
  })

  it("trims punctuation from the ends but keeps it inside", () => {
    expect(queryWords("IBAN: (CZ65) 12/2026, e-mail.")).toEqual(["IBAN", "CZ65", "12/2026", "e-mail"])
  })

  it("drops tsquery syntax and quotes, so nothing can break out", () => {
    expect(toTsQuery("a' | b) & !c:* <-> d\\")).toBe("'a':* & 'b':* & 'c':* & 'd':*")
    for (const q of ["it's", "x' & 'y", "':*", "\\'"]) {
      const out = toTsQuery(q)
      if (out) expect(out).toMatch(/^('[^'\\&|!():*<>]+':\*)( & '[^'\\&|!():*<>]+':\*)*$/)
    }
  })

  it("leaves out single letters unless that's all there is", () => {
    expect(queryWords("Smlouva č. 12")).toEqual(["Smlouva", "12"])
    expect(queryWords("č")).toEqual(["č"])
  })

  it("is null when nothing is left to look for", () => {
    expect(toTsQuery("  ")).toBeNull()
    expect(toTsQuery("&& || !!")).toBeNull()
  })

  it("keeps at most 8 different words", () => {
    expect(queryWords("a1 a2 a3 a4 a5 a6 a7 a8 a9 a1")).toHaveLength(8)
  })
})

describe("cleanText", () => {
  it("removes NUL and control characters, soft hyphens and extra spaces", () => {
    expect(cleanText("Ná\u00adjem\u0000ní   smlouva\t\r\n\n\n\n  IBAN \n")).toBe("Nájem ní smlouva\n\nIBAN")
  })

  it("caps the length without splitting a character", () => {
    expect(cleanText("abc😀", 4)).toBe("abc")
    expect(cleanText("abcdef", 4)).toBe("abcd")
  })
})

describe("textKind", () => {
  it("reads PDFs, plain text and the images OCR decodes", () => {
    expect(textKind("application/pdf")).toBe("pdf")
    expect(textKind("text/markdown")).toBe("text")
    expect(textKind("image/jpeg")).toBe("image")
    expect(textKind("image/heic")).toBeNull()
    expect(textKind("application/zip")).toBeNull()
    expect(READABLE_TYPES.every((t) => textKind(t) !== null)).toBe(true)
  })
})

describe("textStatusLine", () => {
  const base: FileTextState = { status: "indexed", method: "ocr", reason: "", pages: 2, chars: 1234, working: false, extractedAt: null }

  it("says how the text was found", () => {
    expect(textStatusLine(base)).toEqual({ label: "Text extracted ✓", detail: "Read with OCR · 2 pages · 1,234 characters", tone: "ok" })
    expect(textStatusLine({ ...base, chars: 0 }).label).toBe("No text found")
  })

  it("covers waiting, working, failed, skipped and never queued", () => {
    expect(textStatusLine({ ...base, status: "pending" }).label).toBe("Waiting to extract text")
    expect(textStatusLine({ ...base, status: "pending", working: true }).label).toBe("Extracting text…")
    expect(textStatusLine({ ...base, status: "failed", reason: "Timed out after 3 minutes" })).toMatchObject({ tone: "bad", detail: "Timed out after 3 minutes" })
    expect(textStatusLine({ ...base, status: "skipped", reason: "Personal document: not indexed" }).detail).toBe("Personal document: not indexed")
    expect(textStatusLine(null).label).toBe("Not indexed yet")
  })
})

describe("textProgress", () => {
  it("is the share of files done", () => {
    expect(textProgress({ total: 10, pending: 2, missing: 3 })).toBe(0.5)
    expect(textProgress({ total: 0, pending: 0, missing: 0 })).toBe(1)
  })
})

describe("image bytes", () => {
  it("reads PNG and JPEG sizes from their headers", () => {
    const png = new Uint8Array(24)
    png.set([0x89, 0x50, 0x4e, 0x47])
    new DataView(png.buffer).setUint32(16, 640)
    new DataView(png.buffer).setUint32(20, 150)
    expect(imageDimensions(png)).toEqual({ width: 640, height: 150 })

    // SOI, an APP0 segment (length 4), then SOF0 with height 150 and width 640.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 150, 2, 128, 3, 0, 0, 0])
    expect(imageDimensions(jpeg)).toEqual({ width: 640, height: 150 })
    expect(imageDimensions(new Uint8Array([1, 2, 3]))).toBeNull()
  })

  it("turns pdf.js pixels into grey and PGM", () => {
    expect(Array.from(toGrey({ width: 2, height: 1, kind: 2, data: new Uint8Array([255, 255, 255, 0, 0, 0]) })!)).toEqual([255, 0])
    // 1-bit: a set bit is white.
    expect(Array.from(toGrey({ width: 3, height: 1, kind: 1, data: new Uint8Array([0b10100000]) })!)).toEqual([255, 0, 255])
    const pgm = toPgm(new Uint8Array([7, 8]), 2, 1)
    expect(new TextDecoder().decode(pgm.subarray(0, 11))).toBe("P5\n2 1\n255\n")
    expect(Array.from(pgm.subarray(11))).toEqual([7, 8])
  })

  it("turns a page upright", () => {
    // 2 × 1: [a b] → 90° clockwise → 1 × 2: [a; b]
    expect(rotateGrey(new Uint8Array([1, 2]), 2, 1, 90)).toEqual({ grey: new Uint8Array([1, 2]), width: 1, height: 2 })
    // 2 × 2: [1 2; 3 4] → 90° → [3 1; 4 2], 270° → [2 4; 1 3], 180° → [4 3; 2 1]
    expect(Array.from(rotateGrey(new Uint8Array([1, 2, 3, 4]), 2, 2, 90).grey)).toEqual([3, 1, 4, 2])
    expect(Array.from(rotateGrey(new Uint8Array([1, 2, 3, 4]), 2, 2, 270).grey)).toEqual([2, 4, 1, 3])
    expect(Array.from(rotateGrey(new Uint8Array([1, 2, 3, 4]), 2, 2, 180).grey)).toEqual([4, 3, 2, 1])
  })
})
