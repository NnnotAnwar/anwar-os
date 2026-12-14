import { describe, expect, it } from "vitest"
import {
  ACCEPT,
  checkInput,
  formatBytes,
  formatSavings,
  outputFileName,
  parseMaxEdge,
  savingsPercent,
  targetDimensions,
  uniqueFileNames,
} from "./image"

describe("targetDimensions", () => {
  it("scales the long edge down, keeping the aspect ratio", () => {
    expect(targetDimensions(4032, 3024, 1920)).toEqual({ width: 1920, height: 1440 })
    expect(targetDimensions(3024, 4032, 1920)).toEqual({ width: 1440, height: 1920 })
  })

  it("never upscales", () => {
    expect(targetDimensions(800, 600, 1920)).toEqual({ width: 800, height: 600 })
    expect(targetDimensions(1920, 1080, 1920)).toEqual({ width: 1920, height: 1080 })
  })

  it("keeps the original size without a limit", () => {
    expect(targetDimensions(4032, 3024, null)).toEqual({ width: 4032, height: 3024 })
  })

  it("rounds and keeps at least 1 px", () => {
    expect(targetDimensions(10000, 3, 100)).toEqual({ width: 100, height: 1 })
    expect(targetDimensions(1000, 333, 500)).toEqual({ width: 500, height: 167 })
  })
})

describe("outputFileName", () => {
  it("swaps the extension", () => {
    expect(outputFileName("photo.jpg", "webp")).toBe("photo.webp")
    expect(outputFileName("IMG_0001.PNG", "jpeg")).toBe("IMG_0001.jpg")
    expect(outputFileName("scan.webp", "avif")).toBe("scan.avif")
  })

  it("keeps dots inside the name", () => {
    expect(outputFileName("trip.2026.06.jpeg", "png")).toBe("trip.2026.06.png")
  })

  it("adds an extension when there is none", () => {
    expect(outputFileName("photo", "webp")).toBe("photo.webp")
    expect(outputFileName(".hidden", "webp")).toBe(".hidden.webp")
    expect(outputFileName("", "jpeg")).toBe("image.jpg")
  })
})

describe("uniqueFileNames", () => {
  it("numbers repeats", () => {
    expect(uniqueFileNames(["a.webp", "b.webp", "a.webp", "A.webp"])).toEqual(["a.webp", "b.webp", "a (2).webp", "A (3).webp"])
  })

  it("skips numbers already taken", () => {
    expect(uniqueFileNames(["a (2).webp", "a.webp", "a.webp"])).toEqual(["a (2).webp", "a.webp", "a (3).webp"])
  })
})

describe("formatBytes", () => {
  it("uses decimal units", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(999)).toBe("999 B")
    expect(formatBytes(1000)).toBe("1 KB")
    expect(formatBytes(1500)).toBe("1.5 KB")
    expect(formatBytes(245_000)).toBe("245 KB")
    expect(formatBytes(3_456_789)).toBe("3.5 MB")
    expect(formatBytes(12_400_000)).toBe("12 MB")
    expect(formatBytes(2_000_000_000)).toBe("2 GB")
  })

  it("shows a dash for nonsense", () => {
    expect(formatBytes(Number.NaN)).toBe("—")
    expect(formatBytes(-1)).toBe("—")
  })
})

describe("savings", () => {
  it("computes the percent saved", () => {
    expect(savingsPercent(1000, 250)).toBe(75)
    expect(savingsPercent(1000, 1200)).toBe(-20)
    expect(savingsPercent(0, 100)).toBe(0)
  })

  it("formats smaller, larger and same", () => {
    expect(formatSavings(4_000_000, 1_000_000)).toBe("−75%")
    expect(formatSavings(100_000, 108_000)).toBe("+8% larger")
    expect(formatSavings(100_000, 100_200)).toBe("Same size")
  })
})

describe("checkInput", () => {
  it("accepts the formats every browser decodes", () => {
    expect(checkInput({ name: "a.jpg", type: "image/jpeg" })).toBe("ok")
    expect(checkInput({ name: "a.gif", type: "image/gif" })).toBe("ok")
    expect(checkInput({ name: "a.avif", type: "image/avif" })).toBe("ok")
    expect(checkInput({ name: "a.webp", type: "" })).toBe("ok")
  })

  it("spots HEIC by type or extension", () => {
    expect(checkInput({ name: "IMG_1234.HEIC", type: "image/heic" })).toBe("heic")
    expect(checkInput({ name: "IMG_1234.heic", type: "" })).toBe("heic")
    expect(checkInput({ name: "x", type: "image/heif" })).toBe("heic")
  })

  it("lets other images through for the browser to try", () => {
    expect(checkInput({ name: "a.tiff", type: "image/tiff" })).toBe("other")
    expect(checkInput({ name: "a.bmp", type: "" })).toBe("other")
  })

  it("rejects what isn't an image", () => {
    expect(checkInput({ name: "notes.txt", type: "text/plain" })).toBe("unsupported")
    expect(checkInput({ name: "notes.txt", type: "" })).toBe("unsupported")
    expect(checkInput({ name: "clip.mov", type: "video/quicktime" })).toBe("unsupported")
  })

  it("leaves HEIC out of the picker's accept list", () => {
    expect(ACCEPT).toBe("image/*")
    expect(ACCEPT).not.toMatch(/heic|heif/i)
  })
})

describe("parseMaxEdge", () => {
  it("reads whole pixels", () => {
    expect(parseMaxEdge("1600")).toBe(1600)
    expect(parseMaxEdge(" 3 000 ")).toBe(3000)
  })

  it("explains bad input", () => {
    expect(parseMaxEdge("")).toBe("Enter a size in px")
    expect(parseMaxEdge("12.5")).toBe("Use whole pixels")
    expect(parseMaxEdge("8")).toBe("At least 16 px")
    expect(typeof parseMaxEdge("99999")).toBe("string")
  })
})
