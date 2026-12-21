import { describe, expect, it } from "vitest"
import type { MediaItem } from "@/modules/media/schema"
import { botMedia } from "./media"

const base: MediaItem = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "book",
  status: "in_progress",
  title: "Dune",
  creator: "Frank Herbert",
  year: 1965,
  coverUrl: "",
  rating: null,
  startedOn: "2026-12-01",
  finishedOn: null,
  notes: "private",
  tags: [],
  url: "",
  currentPage: 120,
  totalPages: 600,
  season: null,
  episode: null,
  showOnNow: true,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-20T10:00:00.000Z",
}

describe("botMedia", () => {
  it("gives a book its page line and percent, and no notes", () => {
    const item = botMedia(base, "https://os.example")
    expect(item).toEqual({
      id: base.id,
      kind: "book",
      emoji: "📖",
      title: "Dune",
      creator: "Frank Herbert",
      label: "p. 120 of 600 · 20 %",
      percent: 20,
      currentPage: 120,
      totalPages: 600,
      next: null,
      rating: null,
      url: `https://os.example/app/media/${base.id}`,
    })
    expect(JSON.stringify(item)).not.toContain("private")
  })

  it("gives a series the episode +1 ep logs", () => {
    const series = botMedia({ ...base, kind: "series", currentPage: null, totalPages: null, season: 2, episode: 5 }, "")
    expect(series).toMatchObject({ emoji: "📺", label: "S2 · E5", percent: null, next: { season: 2, episode: 6 } })
    expect(botMedia({ ...base, kind: "film", currentPage: null }, "")).toMatchObject({ label: "", next: null })
  })
})
