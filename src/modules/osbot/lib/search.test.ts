import { describe, expect, it } from "vitest"
import { topHits } from "./search"

const hit = (id: string, title: string, extra: Record<string, unknown> = {}) => ({ id, title, href: `/app/x/${id}`, ...extra })

describe("topHits", () => {
  it("ranks across modules by match, then group and module order, and makes absolute links", () => {
    const result = {
      query: "coffee",
      groups: [
        { moduleId: "notes", moduleName: "Notes", more: false, hits: [hit("n1", "Notes on coffee", { meta: ["", "12 Dec"] }), hit("n2", "Coffee")] },
        { moduleId: "budget", moduleName: "Budget", more: false, hits: [hit("b1", "Coffee beans", { aside: "−250 CZK" })] },
        { moduleId: "tasks", moduleName: "Tasks", more: false, hits: [hit("t1", "Buy filters", { snippet: "for the coffee" })] },
      ],
    }
    expect(topHits(result, 8, "https://os.example")).toEqual({
      items: [
        { module: "notes", moduleName: "Notes", title: "Coffee", meta: null, url: "https://os.example/app/x/n2" },
        { module: "budget", moduleName: "Budget", title: "Coffee beans", meta: "−250 CZK", url: "https://os.example/app/x/b1" },
        { module: "notes", moduleName: "Notes", title: "Notes on coffee", meta: "12 Dec", url: "https://os.example/app/x/n1" },
        { module: "tasks", moduleName: "Tasks", title: "Buy filters", meta: null, url: "https://os.example/app/x/t1" },
      ],
      more: false,
    })
  })

  it("keeps `limit` and says when there is more", () => {
    const hits = Array.from({ length: 5 }, (_, i) => hit(`n${i}`, `Note ${i}`))
    expect(topHits({ query: "note", groups: [{ moduleId: "notes", moduleName: "Notes", more: false, hits }] }, 3, "").items.map((i) => i.title)).toEqual([
      "Note 0",
      "Note 1",
      "Note 2",
    ])
    expect(topHits({ query: "note", groups: [{ moduleId: "notes", moduleName: "Notes", more: false, hits }] }, 3, "").more).toBe(true)
    expect(topHits({ query: "note", groups: [{ moduleId: "notes", moduleName: "Notes", more: true, hits: hits.slice(0, 2) }] }, 3, "").more).toBe(true)
  })

  it("is empty without hits", () => {
    expect(topHits({ query: "zzz", groups: [] }, 8, "")).toEqual({ items: [], more: false })
  })
})
