import { describe, expect, it } from "vitest"
import { titleFromBody } from "./title"

describe("titleFromBody", () => {
  it("takes the first line of text", () => {
    expect(titleFromBody("Buy milk\nand bread")).toBe("Buy milk")
    expect(titleFromBody("\n\n  Later line  ")).toBe("Later line")
  })

  it("drops Markdown marks", () => {
    expect(titleFromBody("## **Plan** for _May_")).toBe("Plan for May")
    expect(titleFromBody("- [ ] call the bank")).toBe("call the bank")
    expect(titleFromBody("1. first step")).toBe("first step")
    expect(titleFromBody("> a quote with [a link](https://x.y)")).toBe("a quote with a link")
    expect(titleFromBody("![photo](/raw/1)\nCaption")).toBe("Caption")
  })

  it("cuts a long line at a word", () => {
    const title = titleFromBody(`${"word ".repeat(30)}end`)
    expect(title.length).toBeLessThanOrEqual(81)
    expect(title.endsWith("word…")).toBe(true)
  })

  it("is empty without text", () => {
    expect(titleFromBody("")).toBe("")
    expect(titleFromBody("  \n- \n")).toBe("")
    expect(titleFromBody("/")).toBe("")
    expect(titleFromBody("/\n---\nReal words")).toBe("Real words")
  })
})
