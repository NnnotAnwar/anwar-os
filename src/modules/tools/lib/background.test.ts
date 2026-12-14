import { describe, expect, it } from "vitest"
import {
  alphaBounds,
  clampCrop,
  composite,
  cvFileName,
  featherAlpha,
  HEADROOM,
  headCrop,
  largestCrop,
  MIN_CROP,
  nudgeCrop,
  parseHexColor,
  pixelCrop,
  resizeAlpha,
  zoomCrop,
  type Alpha,
} from "./background"
import model from "./background-model.json"

/** A matte with the given rectangles filled solid. */
function matte(width: number, height: number, rects: [number, number, number, number][]): Alpha {
  const data = new Uint8ClampedArray(width * height)
  for (const [x0, y0, w, h] of rects) for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) data[y * width + x] = 255
  return { data, width, height }
}

describe("cvFileName", () => {
  it("swaps the extension for -cv.png / -cv.jpg", () => {
    expect(cvFileName("IMG_2041.HEIC", "png")).toBe("IMG_2041-cv.png")
    expect(cvFileName("me.jpeg", "jpg")).toBe("me-cv.jpg")
  })
  it("keeps dots inside the name", () => {
    expect(cvFileName("jan.novak.2026.jpg", "png")).toBe("jan.novak.2026-cv.png")
  })
  it("falls back to 'photo' for an empty name", () => {
    expect(cvFileName("", "png")).toBe("photo-cv.png")
    expect(cvFileName("   ", "jpg")).toBe("photo-cv.jpg")
  })
  it("keeps a bare dotfile name whole", () => {
    expect(cvFileName(".png", "png")).toBe(".png-cv.png")
  })
})

describe("parseHexColor", () => {
  it("reads 6- and 3-digit hex", () => {
    expect(parseHexColor("#dce8f4")).toEqual({ r: 0xdc, g: 0xe8, b: 0xf4 })
    expect(parseHexColor("#FFF")).toEqual({ r: 255, g: 255, b: 255 })
  })
  it("rejects anything else", () => {
    expect(parseHexColor("blue")).toBeNull()
    expect(parseHexColor("#12345")).toBeNull()
  })
})

describe("resizeAlpha", () => {
  it("keeps a flat matte flat", () => {
    const out = resizeAlpha({ data: new Uint8Array(4).fill(200), width: 2, height: 2 }, 7, 5)
    expect(out.length).toBe(35)
    expect([...out].every((v) => v === 200)).toBe(true)
  })
  it("interpolates between pixels and clamps at the edges", () => {
    // 0 | 255 stretched to 4 wide: centres at -0.25, 0.25, 0.75, 1.25 of the source.
    const out = resizeAlpha({ data: new Uint8Array([0, 255]), width: 2, height: 1 }, 4, 1)
    expect([...out]).toEqual([0, 64, 191, 255])
  })
  it("downscales too", () => {
    const out = resizeAlpha({ data: new Uint8Array([0, 0, 255, 255]), width: 4, height: 1 }, 2, 1)
    expect([...out]).toEqual([0, 255])
  })
})

describe("featherAlpha", () => {
  it("returns an unchanged copy at radius 0", () => {
    const m = matte(4, 4, [[1, 1, 2, 2]])
    const out = featherAlpha(m, 0)
    expect([...out]).toEqual([...m.data])
    expect(out).not.toBe(m.data)
  })
  it("softens a hard edge into a ramp, leaving the far inside and outside alone", () => {
    const m = matte(40, 1, [[20, 0, 20, 1]])
    const out = featherAlpha(m, 4)
    expect(out[0]).toBe(0)
    expect(out[39]).toBe(255)
    expect(out[18]! > 0 && out[18]! < 128).toBe(true)
    expect(out[21]! > 128 && out[21]! < 255).toBe(true)
    for (let i = 1; i < 40; i++) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]!)
  })
})

describe("alphaBounds", () => {
  it("finds the solid pixels' box", () => {
    expect(alphaBounds(matte(10, 8, [[2, 3, 4, 2], [5, 1, 1, 1]]))).toEqual({ x: 2, y: 1, width: 4, height: 4 })
  })
  it("ignores faint pixels and returns null with no person", () => {
    const m = matte(5, 5, [])
    m.data[12] = 100
    expect(alphaBounds(m)).toBeNull()
  })
})

describe("crop boxes", () => {
  const image = { width: 1000, height: 800 }

  it("largestCrop: biggest centred box of the shape", () => {
    expect(largestCrop(image, 1)).toEqual({ x: 100, y: 0, width: 800, height: 800 })
    const portrait = largestCrop(image, 3 / 4)
    expect(portrait.height).toBe(800)
    expect(portrait.width).toBeCloseTo(600)
    expect(portrait.x).toBeCloseTo(200)
  })

  it("clampCrop shrinks an oversized crop keeping its shape, then slides it inside", () => {
    const c = clampCrop({ x: -100, y: 500, width: 1200, height: 1600 }, image)
    expect(c.width / c.height).toBeCloseTo(0.75)
    expect(c.height).toBeCloseTo(800)
    expect(c.y).toBe(0)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.x + c.width).toBeLessThanOrEqual(1000)
  })

  it("nudgeCrop moves by a share of the crop and stops at the edge", () => {
    const start = { x: 100, y: 100, width: 200, height: 200 }
    expect(nudgeCrop(start, 0.1, -0.05, image)).toEqual({ x: 120, y: 90, width: 200, height: 200 })
    expect(nudgeCrop(start, -1, 0, image).x).toBe(0)
    expect(nudgeCrop(start, 0, 10, image).y).toBe(600)
  })

  it("zoomCrop scales around the centre, never below the minimum or beyond the image", () => {
    const start = { x: 300, y: 200, width: 300, height: 400 }
    const zin = zoom(start, 0.5)
    expect(zin).toEqual({ x: 375, y: 300, width: 150, height: 200 })
    const tiny = zoom(start, 0.01)
    expect(Math.min(tiny.width, tiny.height)).toBeCloseTo(MIN_CROP)
    const out = zoom(start, 10)
    expect(out.height).toBeCloseTo(800)
    expect(out.width / out.height).toBeCloseTo(0.75)
    function zoom(r: typeof start, f: number) {
      return zoomCrop(r, f, image)
    }
  })

  it("pixelCrop rounds to whole pixels inside the image", () => {
    expect(pixelCrop({ x: 10.4, y: 19.6, width: 99.5, height: 2000 }, image)).toEqual({ x: 10, y: 20, width: 100, height: 780 })
  })
})

describe("headCrop", () => {
  // A 200×300 matte: head 40 wide at the top (rows 40–89), shoulders 120 wide from row 90 down.
  const person = matte(200, 300, [
    [80, 40, 40, 50],
    [40, 90, 120, 210],
  ])

  it("frames head and shoulders with headroom, centred on the head", () => {
    const c = headCrop(person, { width: 200, height: 300 }, 3 / 4)
    expect(c.width / c.height).toBeCloseTo(0.75)
    // Shoulders (120) fill most of the width.
    expect(c.width).toBeGreaterThan(120)
    expect(c.width).toBeLessThan(160)
    // Headroom above the hair.
    expect(c.y).toBeCloseTo(40 - c.height * HEADROOM)
    // Centred on the head (x 80–120 → 100).
    expect(c.x + c.width / 2).toBeCloseTo(100)
  })

  it("scales from the model's matte to the full photo", () => {
    const small = headCrop(person, { width: 200, height: 300 }, 1)
    const big = headCrop(person, { width: 1000, height: 1500 }, 1)
    expect(big.x).toBeCloseTo(small.x * 5)
    expect(big.y).toBeCloseTo(small.y * 5)
    expect(big.width).toBeCloseTo(small.width * 5)
  })

  it("ignores wide things below the crop (a desk, arms)", () => {
    const withDesk = matte(200, 300, [
      [80, 20, 40, 50],
      [55, 70, 90, 100],
      [0, 260, 200, 40],
    ])
    const c = headCrop(withDesk, { width: 200, height: 300 }, 3 / 4)
    expect(c.width).toBeLessThan(140)
  })

  it("shrinks to fit when the person fills the frame, keeping the head in", () => {
    const filling = matte(100, 120, [
      [30, 5, 40, 30],
      [0, 35, 100, 85],
    ])
    const c = headCrop(filling, { width: 100, height: 120 }, 3 / 4)
    expect(c.width).toBeLessThanOrEqual(100)
    expect(c.height).toBeLessThanOrEqual(120)
    expect(c.y).toBeLessThanOrEqual(5)
    expect(c.width / c.height).toBeCloseTo(0.75)
  })

  it("falls back to the largest centred crop with no person", () => {
    expect(headCrop(matte(10, 10, []), { width: 100, height: 50 }, 1)).toEqual(largestCrop({ width: 100, height: 50 }, 1))
  })
})

describe("composite", () => {
  // 2×1 photo: a red pixel and a green one; matte: fully in, half in.
  const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255])
  const alpha = new Uint8ClampedArray([255, 128])
  const size = { width: 2, height: 1 }
  const all = { x: 0, y: 0, width: 2, height: 1 }

  it("keeps colour and uses the matte as alpha when transparent", () => {
    expect([...composite(rgba, alpha, size, all, null)]).toEqual([255, 0, 0, 255, 0, 255, 0, 128])
  })

  it("blends over a background colour: photo × a + bg × (1 − a), opaque", () => {
    const out = composite(rgba, alpha, size, all, { r: 0, g: 0, b: 255 })
    expect([...out]).toEqual([255, 0, 0, 255, 0, 128, 127, 255])
  })

  it("cuts out only the crop", () => {
    const out = composite(rgba, alpha, size, { x: 1, y: 0, width: 1, height: 1 }, { r: 255, g: 255, b: 255 })
    expect([...out]).toEqual([127, 255, 127, 255])
  })
})

describe("background-model.json", () => {
  it("pins a full commit and a sha256 for every file", () => {
    expect(model.revision).toMatch(/^[0-9a-f]{40}$/)
    for (const file of model.files) expect(file.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(model.files.map((f) => f.path)).toContain("onnx/model_quantized.onnx")
  })
})
