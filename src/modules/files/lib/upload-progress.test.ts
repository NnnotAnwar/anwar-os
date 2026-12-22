import { describe, expect, it } from "vitest"
import { filePercent, overallPercent, uploadPercent } from "./upload-progress"

describe("filePercent", () => {
  it("is the share of bytes sent, capped at 100", () => {
    expect(filePercent(0, 200)).toBe(0)
    expect(filePercent(50, 200)).toBe(25)
    expect(filePercent(300, 200)).toBe(100)
  })

  it("reads 0 for an empty file, not a full bar", () => {
    expect(filePercent(0, 0)).toBe(0)
  })
})

describe("uploadPercent", () => {
  it("is empty while waiting, even for an empty file", () => {
    expect(uploadPercent({ status: "queued", loaded: 0, size: 0 })).toBe(0)
    expect(uploadPercent({ status: "queued", loaded: 0, size: 100 })).toBe(0)
  })

  it("follows the bytes while uploading and is full once they're in", () => {
    expect(uploadPercent({ status: "uploading", loaded: 30, size: 100 })).toBe(30)
    expect(uploadPercent({ status: "uploading", loaded: 0, size: 0 })).toBe(0)
    expect(uploadPercent({ status: "saving", loaded: 0, size: 0 })).toBe(100)
    expect(uploadPercent({ status: "done", loaded: 0, size: 100 })).toBe(100)
  })
})

describe("overallPercent", () => {
  it("weighs by bytes and leaves failed files out", () => {
    expect(
      overallPercent([
        { status: "done", loaded: 0, size: 300 },
        { status: "uploading", loaded: 50, size: 100 },
        { status: "queued", loaded: 0, size: 600 },
        { status: "error", loaded: 0, size: 10_000 },
      ]),
    ).toBe(35)
  })

  it("counts files when they're all empty", () => {
    expect(overallPercent([{ status: "queued", loaded: 0, size: 0 }])).toBe(0)
    expect(
      overallPercent([
        { status: "done", loaded: 0, size: 0 },
        { status: "queued", loaded: 0, size: 0 },
      ]),
    ).toBe(50)
  })

  it("is full when nothing is left to send", () => {
    expect(overallPercent([])).toBe(100)
    expect(overallPercent([{ status: "error", loaded: 0, size: 5 }])).toBe(100)
  })
})
