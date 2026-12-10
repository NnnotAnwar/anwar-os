import { describe, expect, it } from "vitest"
import { isNoteIcon, pageTree, withDescendants } from "./schema"

describe("isNoteIcon", () => {
  it("takes one emoji or nothing", () => {
    for (const ok of ["", "📝", "🇰🇿", "👍🏽", "👩‍💻", "❤️", "1️⃣"]) expect(isNoteIcon(ok), ok).toBe(true)
    for (const bad of ["a", "📝📝", "📝 ", "1", "#", "x".repeat(17)]) expect(isNoteIcon(bad), bad).toBe(false)
  })
})

describe("pageTree", () => {
  const n = (id: string, parentId: string | null = null) => ({ id, parentId })

  it("puts pages under their parent, in list order", () => {
    const { roots, children } = pageTree([n("a"), n("b", "a"), n("c"), n("d", "a"), n("e", "b")])
    expect(roots.map((r) => r.id)).toEqual(["a", "c"])
    expect(children.get("a")!.map((r) => r.id)).toEqual(["b", "d"])
    expect(children.get("b")!.map((r) => r.id)).toEqual(["e"])
  })

  it("shows a page whose parent isn't in the list at the top", () => {
    expect(pageTree([n("b", "missing")]).roots.map((r) => r.id)).toEqual(["b"])
  })

  it("finds every page inside one", () => {
    const { children } = pageTree([n("a"), n("b", "a"), n("c", "b"), n("d")])
    expect([...withDescendants("a", children)].sort()).toEqual(["a", "b", "c"])
  })
})
