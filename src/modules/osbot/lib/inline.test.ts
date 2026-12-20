import { describe, expect, it } from "vitest"
import { ideaItem, INLINE_TEXT_MAX, linkItem, noteItem, pageItems, pageMatches, projectItem, rankItems, shareableText, taskItem } from "./inline"

const BASE = "https://os.example"
const note = (extra: Partial<Parameters<typeof noteItem>[0]> = {}) => ({
  id: "n1",
  title: "Coffee notes",
  body: "# Brewing\n\nUse **fresh** beans, see [the guide](https://example.com/guide).\n\n![cup](/api/files/f1/download)\n- grind\n- [x] buy filters",
  isPublic: false,
  slug: null,
  excerpt: "",
  ...extra,
})

describe("shareableText", () => {
  it("keeps line breaks, turns links and pictures into their text and list marks into bullets", () => {
    expect(shareableText(note().body)).toEqual({ text: "Brewing\n\nUse fresh beans, see the guide.\n\ncup\n• grind\n☑ buy filters", cut: false })
  })

  it("keeps snake_case and arithmetic, strips emphasis and code", () => {
    expect(shareableText("a file_name, 2*3, _italic_ and `code`").text).toBe("a file_name, 2*3, italic and code")
  })

  it("cuts long text on a word with an ellipsis", () => {
    const { text, cut } = shareableText("word ".repeat(2000))
    expect(cut).toBe(true)
    expect(text.length).toBeLessThanOrEqual(INLINE_TEXT_MAX)
    expect(text.endsWith("word…")).toBe(true)
  })
})

describe("items by kind", () => {
  it("a private note shares its text, labelled private, with no link into the app", () => {
    const item = noteItem(note(), BASE, "beans")
    expect(item).toMatchObject({ id: "note:n1", kind: "note", title: "Coffee notes", url: null, cut: false, thumbnail: null })
    expect(item.description.startsWith("🔒 Private note · ")).toBe(true)
    expect(item.text).toContain("Use fresh beans")
    expect(JSON.stringify(item)).not.toMatch(/\/app\/|\/api\/files/)
  })

  it("a published note shares its /writing URL and no text", () => {
    const item = noteItem(note({ isPublic: true, slug: "coffee", excerpt: "All about coffee." }), BASE)
    expect(item).toEqual({
      id: "article:n1",
      kind: "article",
      title: "Coffee notes",
      description: "Published · All about coffee.",
      url: "https://os.example/writing/coffee",
      text: null,
      cut: false,
      thumbnail: null,
    })
  })

  it("a link shares its URL and the site's description, never the owner's note", () => {
    const item = linkItem({
      id: "l1",
      url: "https://www.example.com/a",
      title: "",
      description: "A guide",
      site_name: "",
      favicon_url: "http://insecure.example/icon.png",
    })
    expect(item).toEqual({
      id: "link:l1",
      kind: "link",
      title: "example.com",
      description: "example.com · A guide",
      url: "https://www.example.com/a",
      text: null,
      cut: false,
      thumbnail: null,
    })
    expect(linkItem({ id: "l2", url: "https://x.dev", title: "X", description: "", site_name: "X", favicon_url: "https://x.dev/i.png" }).thumbnail).toBe(
      "https://x.dev/i.png",
    )
  })

  it("only public projects, with their page and cover", () => {
    const project = { id: "p1", title: "osbot", slug: "osbot", summary: "A bot", isPublic: true, coverUrl: "https://img.example/c.jpg" }
    expect(projectItem(project, BASE)).toMatchObject({ id: "project:p1", url: "https://os.example/projects/osbot", text: null, thumbnail: "https://img.example/c.jpg" })
    expect(projectItem({ ...project, isPublic: false }, BASE)).toBeNull()
  })

  it("ideas and tasks share their text", () => {
    expect(ideaItem({ id: "i1", title: "Coffee app", body: "Track **beans**" })).toMatchObject({ kind: "idea", url: null, text: "Track beans" })
    expect(ideaItem({ id: "i2", title: "Bare", body: "" }).text).toBeNull()
    const task = taskItem({ id: "t1", title: "Buy coffee", notes: "", dueDate: "2026-12-21", doneAt: null })
    expect(task).toMatchObject({ id: "task:t1", kind: "task", description: "Task · due 2026-12-21", url: null, text: null })
  })

  it("pages: /now always, /cv only when published", () => {
    expect(pageItems(null, BASE).map((p) => p.url)).toEqual(["https://os.example/now"])
    expect(pageItems({ fullName: "Anwar", headline: "", isPublic: false }, BASE).map((p) => p.id)).toEqual(["page:now"])
    const [cv] = pageItems({ fullName: "Anwar K", headline: "Developer", isPublic: true }, BASE)
    expect(cv).toMatchObject({ id: "page:cv", title: "CV · Anwar K", url: "https://os.example/cv" })
    expect(pageMatches("cv", [cv!.title, ...cv!.keywords])).toBe(true)
    expect(pageMatches("resu", [cv!.title, ...cv!.keywords])).toBe(true)
    expect(pageMatches("develop", [cv!.title, ...cv!.keywords])).toBe(true)
    expect(pageMatches("o", ["now"])).toBe(false)
    expect(pageMatches("", ["now"])).toBe(false)
  })
})

describe("rankItems", () => {
  it("ranks by match across sources, keeps source order on ties, drops duplicates and keeps the limit", () => {
    const a = linkItem({ id: "l1", url: "https://a.example", title: "Notes on coffee", description: "", site_name: "", favicon_url: "" })
    const b = noteItem(note({ id: "n2", title: "Coffee" }), BASE)
    const c = taskItem({ id: "t1", title: "Buy filters", notes: "for the coffee", dueDate: null, doneAt: null }, "coffee")
    expect(rankItems("coffee", [[a], [b, b], [c]]).map((i) => i.id)).toEqual(["note:n2", "link:l1", "task:t1"])
    expect(rankItems("coffee", [[a], [b], [c]], 2)).toHaveLength(2)
  })
})
