import { describe, expect, it } from "vitest"
import { prepareCaptureUrl } from "./capture-url"

describe("prepareCaptureUrl", () => {
  it("leaves an empty field empty", () => {
    expect(prepareCaptureUrl("")).toEqual({ ok: true, url: "" })
    expect(prepareCaptureUrl("   ")).toEqual({ ok: true, url: "" })
  })

  it("adds https:// to a bare address", () => {
    expect(prepareCaptureUrl("example.com")).toEqual({ ok: true, url: "https://example.com/" })
    expect(prepareCaptureUrl(" www.example.com/a?b=1 ")).toEqual({ ok: true, url: "https://www.example.com/a?b=1" })
  })

  it("keeps an http(s) address as it is", () => {
    expect(prepareCaptureUrl("http://example.com/page")).toEqual({ ok: true, url: "http://example.com/page" })
    expect(prepareCaptureUrl("https://react.dev/learn")).toEqual({ ok: true, url: "https://react.dev/learn" })
  })

  it("refuses what can't be a web address", () => {
    for (const raw of ["hello", "two words.com", "ftp://example.com", "javascript:alert(1)", "mailto:a@b.co"]) {
      expect(prepareCaptureUrl(raw).ok, raw).toBe(false)
    }
  })
})
