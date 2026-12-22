import { describe, expect, it } from "vitest"
import { byRating, countItems, countLine, groupByYear, mediaProgress, nextEpisode, progressLabel, ratingLine, stars, tally, yearLine } from "./progress"
import { datesFor, notesKeepingFinish } from "./dates"

describe("year group tallies and ratings", () => {
  it("counts what's listed per kind", () => {
    expect(countItems([{ kind: "book" }, { kind: "film" }, { kind: "book" }])).toEqual({ book: 2, film: 1, series: 0 })
    expect(countLine(countItems([]))).toBe("nothing yet")
  })

  it("averages only rated items, to one decimal", () => {
    expect(ratingLine([{ rating: 5 }, { rating: 4 }, { rating: null }, { rating: 4 }])).toBe("★ 4.3 avg · 3 rated")
    expect(ratingLine([{ rating: 3 }])).toBe("★ 3.0 avg · 1 rated")
    expect(ratingLine([{ rating: null }])).toBeNull()
    expect(ratingLine([])).toBeNull()
  })

  it("sorts by rating, highest first, unrated last, keeping the given order on ties", () => {
    const items = [
      { id: "a", rating: null },
      { id: "b", rating: 3 },
      { id: "c", rating: 5 },
      { id: "d", rating: 3 },
      { id: "e", rating: 1 },
    ]
    expect(byRating(items).map((i) => i.id)).toEqual(["c", "b", "d", "e", "a"])
    expect(items.map((i) => i.id)).toEqual(["a", "b", "c", "d", "e"])
  })
})

describe("notesKeepingFinish", () => {
  it("moves a cleared finish date to the end of the notes", () => {
    expect(notesKeepingFinish("Loved it.\n", "book", { finishedOn: "2025-03-01" }, { finishedOn: null }, 5000)).toBe(
      "Loved it.\nRead before, finished 2025-03-01.",
    )
    expect(notesKeepingFinish("", "film", { finishedOn: "2025-03-01" }, { finishedOn: null }, 5000)).toBe(
      "Watched before, finished 2025-03-01.",
    )
  })

  it("leaves the notes alone when no finish was cleared or the line doesn't fit", () => {
    expect(notesKeepingFinish("x", "book", { finishedOn: null }, { finishedOn: null }, 5000)).toBe("x")
    expect(notesKeepingFinish("x", "book", { finishedOn: "2025-03-01" }, { finishedOn: "2025-03-01" }, 5000)).toBe("x")
    expect(notesKeepingFinish("x".repeat(4990), "book", { finishedOn: "2025-03-01" }, { finishedOn: null }, 5000)).toBe("x".repeat(4990))
  })
})

const none = { currentPage: null, totalPages: null, season: null, episode: null }

describe("mediaProgress and progressLabel", () => {
  it("reads a book by its pages", () => {
    const p = mediaProgress({ ...none, kind: "book", currentPage: 120, totalPages: 350 })
    expect(p).toEqual({ kind: "pages", current: 120, total: 350, ratio: 120 / 350 })
    expect(progressLabel(p)).toBe("p. 120 of 350 · 34 %")
  })

  it("shows the page alone without a page count, and caps the bar at the end", () => {
    expect(progressLabel(mediaProgress({ ...none, kind: "book", currentPage: 40 }))).toBe("p. 40")
    expect(mediaProgress({ ...none, kind: "book", currentPage: 400, totalPages: 350 })).toMatchObject({ ratio: 1 })
  })

  it("reads a series by season and episode", () => {
    expect(progressLabel(mediaProgress({ ...none, kind: "series", season: 2, episode: 5 }))).toBe("S2 · E5")
    expect(progressLabel(mediaProgress({ ...none, kind: "series", episode: 12 }))).toBe("E12")
  })

  it("has nothing to say for films or untracked items", () => {
    expect(mediaProgress({ ...none, kind: "film", currentPage: 10 })).toBeNull()
    expect(mediaProgress({ ...none, kind: "book" })).toBeNull()
    expect(mediaProgress({ ...none, kind: "series", season: 1 })).toBeNull()
    expect(progressLabel(null)).toBeNull()
  })
})

describe("nextEpisode", () => {
  it("counts on from the last episode, starting at S1 E1", () => {
    expect(nextEpisode({ season: 2, episode: 5 })).toEqual({ season: 2, episode: 6 })
    expect(nextEpisode({ season: null, episode: null })).toEqual({ season: 1, episode: 1 })
  })
})

describe("the yearly tally", () => {
  it("reads like a sentence and leaves out kinds with none", () => {
    expect(yearLine({ year: 2026, book: 14, film: 31, series: 0 })).toBe("2026: 14 books, 31 films")
    expect(countLine({ book: 1, film: 1, series: 2 })).toBe("1 book, 1 film, 2 series")
    expect(countLine({ book: 0, film: 0, series: 0 })).toBe("nothing yet")
  })

  it("gives an empty year when there's no row for it", () => {
    const years = [{ year: 2025, book: 3, film: 0, series: 0 }]
    expect(tally(2025, years)).toBe(years[0])
    expect(tally(2026, years)).toEqual({ year: 2026, book: 0, film: 0, series: 0 })
  })
})

describe("groupByYear", () => {
  it("groups done items by finish year, newest first, undated last, keeping the order within", () => {
    const items = [
      { id: "a", finishedOn: "2026-03-01" },
      { id: "b", finishedOn: null },
      { id: "c", finishedOn: "2024-12-31" },
      { id: "d", finishedOn: "2026-01-15" },
    ]
    expect(groupByYear(items).map((g) => [g.year, g.items.map((i) => i.id)])).toEqual([
      [2026, ["a", "d"]],
      [2024, ["c"]],
      [null, ["b"]],
    ])
  })
})

describe("stars", () => {
  it("draws the rating out of five", () => {
    expect(stars(4)).toBe("★★★★☆")
    expect(stars(null)).toBe("")
  })
})

describe("datesFor", () => {
  const today = "2026-12-21"
  const empty = { startedOn: null, finishedOn: null }

  it("dates a start and a finish today when none was given", () => {
    expect(datesFor("in_progress", empty, today)).toEqual({ startedOn: today, finishedOn: null })
    expect(datesFor("done", { startedOn: "2026-11-02", finishedOn: null }, today)).toEqual({ startedOn: "2026-11-02", finishedOn: today })
  })

  it("keeps the owner's own dates and leaves other statuses alone", () => {
    expect(datesFor("in_progress", { startedOn: "2026-01-01", finishedOn: null }, today).startedOn).toBe("2026-01-01")
    expect(datesFor("done", { startedOn: null, finishedOn: "2025-06-30" }, today).finishedOn).toBe("2025-06-30")
    expect(datesFor("want", empty, today)).toEqual(empty)
    expect(datesFor("dropped", empty, today)).toEqual(empty)
  })

  it("drops an earlier finish when something finished is started again today", () => {
    // done on 1 Dec → back to want → start: the start can't land after the finish.
    expect(datesFor("in_progress", { startedOn: null, finishedOn: "2026-12-01" }, today)).toEqual({ startedOn: today, finishedOn: null })
    // An undated re-read keeps its old start and finish.
    expect(datesFor("in_progress", { startedOn: "2026-11-01", finishedOn: "2026-12-01" }, today)).toEqual({
      startedOn: "2026-11-01",
      finishedOn: "2026-12-01",
    })
  })

  it("never finishes before a start in the future", () => {
    expect(datesFor("done", { startedOn: "2027-01-05", finishedOn: null }, today).finishedOn).toBe("2027-01-05")
  })
})
