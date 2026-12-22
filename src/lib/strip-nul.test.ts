import { describe, expect, it } from "vitest"
import { stripNul } from "./strip-nul"

describe("stripNul", () => {
  it("removes NUL from strings, keys and nested values", () => {
    expect(stripNul("a\u0000b\0")).toBe("ab")
    expect(stripNul(JSON.parse('{"text":"a\\u0000b","tags":["x\\u0000"],"n":{"k\\u0000":"v"}}'))).toEqual({
      text: "ab",
      tags: ["x"],
      n: { k: "v" },
    })
  })

  it("leaves everything else alone", () => {
    const date = new Date(0)
    expect(stripNul(date)).toBe(date)
    expect(stripNul({ n: 1, b: false, z: null, u: undefined })).toEqual({ n: 1, b: false, z: null, u: undefined })
    expect(stripNul("plain")).toBe("plain")
  })
})
