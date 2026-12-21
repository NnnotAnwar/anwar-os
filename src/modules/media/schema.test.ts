import { describe, expect, it } from "vitest"
import { createMediaInput, listedOnNow, setMediaProgressInput, updateMediaInput } from "./schema"

const id = "0b5c3a3e-6d1b-4c1e-9a3b-2f1d6c7e8a90"

describe("createMediaInput", () => {
  it("needs only a kind and a title, and defaults to the want list, shown on /now", () => {
    expect(createMediaInput.parse({ kind: "book", title: "  Dune " })).toMatchObject({
      kind: "book",
      title: "Dune",
      status: "want",
      creator: "",
      tags: [],
      rating: null,
      showOnNow: true,
    })
  })

  it("normalises links and tags, and takes only https covers", () => {
    const parsed = createMediaInput.parse({
      kind: "film",
      title: "Inception",
      url: "www.csfd.cz/film/254156-pocatek/",
      tags: "#Sci-fi, re read",
      coverUrl: "https://example.com/poster.jpg",
    })
    expect(parsed.url).toBe("https://www.csfd.cz/film/254156-pocatek/")
    expect(parsed.tags).toEqual(["sci-fi", "re", "read"])
    expect(createMediaInput.safeParse({ kind: "film", title: "x", coverUrl: "http://example.com/a.jpg" }).success).toBe(false)
    expect(createMediaInput.safeParse({ kind: "film", title: "x", url: "javascript:alert(1)" }).success).toBe(false)
  })

  it("refuses ratings outside 1–5, unknown kinds and a finish before the start", () => {
    expect(createMediaInput.safeParse({ kind: "book", title: "x", rating: 6 }).success).toBe(false)
    expect(createMediaInput.safeParse({ kind: "book", title: "x", rating: 0 }).success).toBe(false)
    expect(createMediaInput.safeParse({ kind: "podcast", title: "x" }).success).toBe(false)
    const backwards = createMediaInput.safeParse({ kind: "book", title: "x", startedOn: "2026-05-02", finishedOn: "2026-05-01" })
    expect(backwards.success).toBe(false)
    expect(backwards.error?.issues[0]?.message).toBe("The finish date can't be before the start date.")
  })
})

describe("updateMediaInput and setMediaProgressInput", () => {
  it("replaces every field", () => {
    expect(updateMediaInput.safeParse({ id, kind: "book", title: "Dune" }).success).toBe(false)
  })

  it("needs something to log", () => {
    expect(setMediaProgressInput.safeParse({ id }).success).toBe(false)
    expect(setMediaProgressInput.parse({ id, episode: 6 })).toEqual({ id, episode: 6 })
  })
})

describe("listedOnNow", () => {
  it("is in progress and not hidden", () => {
    expect(listedOnNow({ status: "in_progress", showOnNow: true })).toBe(true)
    expect(listedOnNow({ status: "in_progress", showOnNow: false })).toBe(false)
    expect(listedOnNow({ status: "done", showOnNow: true })).toBe(false)
  })
})
