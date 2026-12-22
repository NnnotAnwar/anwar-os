import { describe, expect, it } from "vitest"
import { notFoundHint } from "./not-found-hint"

describe("notFoundHint", () => {
  it("points an unpublished article at the articles", () => {
    const hint = notFoundHint("/writing/draft-post")
    expect(hint.link).toEqual({ href: "/writing", label: "See articles" })
    expect(hint.text).toContain("articles")
    expect(hint.text).not.toContain("projects")
  })

  it("points an unpublished case study at the projects", () => {
    expect(notFoundHint("/projects/old-one").link).toEqual({ href: "/projects", label: "See projects" })
  })

  it("stays generic elsewhere, or without a path", () => {
    for (const path of ["/nope", "/writingz", "/", "", null, undefined]) {
      const hint = notFoundHint(path)
      expect(hint.link).toBeUndefined()
      expect(hint.text).not.toMatch(/projects|articles/)
    }
  })
})
