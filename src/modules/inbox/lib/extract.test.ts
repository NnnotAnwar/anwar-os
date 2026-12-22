import { describe, expect, it } from "vitest"
import { hostOf, linkIn, splitCapture, titleAndBody } from "./extract"

describe("splitCapture", () => {
  it("pulls the first link out of the text", () => {
    expect(splitCapture("Read this https://example.com/a?b=1 later")).toEqual({
      text: "Read this later",
      url: "https://example.com/a?b=1",
    })
  })

  it("leaves trailing punctuation outside the link", () => {
    expect(splitCapture("See https://example.com/page.").url).toBe("https://example.com/page")
    expect(splitCapture("(https://example.com/x)").url).toBe("https://example.com/x")
  })

  it("keeps a URL that came separately and the text as typed", () => {
    expect(splitCapture("  Shared from Safari ", "https://a.dev")).toEqual({ text: "Shared from Safari", url: "https://a.dev" })
  })

  it("returns plain text untouched", () => {
    expect(splitCapture("Buy milk\nand eggs")).toEqual({ text: "Buy milk\nand eggs", url: null })
  })

  it("handles a bare link", () => {
    expect(splitCapture("https://example.com")).toEqual({ text: "", url: "https://example.com" })
  })

  it("takes a www. link without a scheme as https", () => {
    expect(splitCapture("Book at www.example.cz/rooms today")).toEqual({ text: "Book at today", url: "https://www.example.cz/rooms" })
    expect(splitCapture("a.www.bc and nowww.xy, me@www.ab")).toEqual({ text: "a.www.bc and nowww.xy, me@www.ab", url: null })
  })
})

describe("linkIn", () => {
  it("finds the link pasted into an item's text and leaves the text alone", () => {
    expect(linkIn("Article for later\nhttps://example.com/a")).toBe("https://example.com/a")
    expect(linkIn("see www.example.com")).toBe("https://www.example.com")
    expect(linkIn("No link here")).toBeNull()
  })
})

describe("titleAndBody", () => {
  it("splits the first line from the rest", () => {
    expect(titleAndBody("Title\nline two\nline three", 200)).toEqual({ title: "Title", body: "line two\nline three" })
  })

  it("shortens a long first line at a word and keeps it whole in the body", () => {
    const long = "word ".repeat(60).trim()
    const { title, body } = titleAndBody(long, 50)
    expect(title.length).toBeLessThanOrEqual(50)
    expect(title.endsWith("…")).toBe(true)
    expect(body).toBe(long)
  })
})

describe("hostOf", () => {
  it("shows the host without www", () => {
    expect(hostOf("https://www.example.com/a")).toBe("example.com")
    expect(hostOf("nonsense")).toBe("nonsense")
  })
})
