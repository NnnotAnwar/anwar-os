import { describe, expect, it } from "vitest"
import { lookupUrl, parseLookup, parseOpenLibrary, parseTvmaze, parseWikidata, readFilmDescription } from "./lookup"

// Trimmed real answers (December 2026). No network here: ../lookup.test.ts
// mocks fetch for the client around these parsers.

const openLibrary = {
  numFound: 49336,
  docs: [
    {
      author_name: ["Frank Herbert"],
      cover_i: 11481354,
      first_publish_year: 1965,
      key: "/works/OL893414W",
      number_of_pages_median: 604,
      title: "Dune",
    },
    { author_name: ["Frank Herbert"], first_publish_year: 1969, key: "/works/OL893461W", title: "Dune Messiah" },
    { key: "/works/OL893414W", title: "Dune (duplicate)" },
    { title: "", key: "/works/OL1W" },
  ],
}

const wikidata = {
  search: [
    { id: "Q25188", label: "Inception", description: "2010 film directed by Christopher Nolan" },
    { id: "Q3406134", label: "date of establishment", description: "date something was established" },
    { id: "Q54888270", label: "Inception", description: "book by S. D. Perry" },
    { id: "Q1", label: "Inception", description: "2014 Indian film" },
    { id: "Q2", label: "Some trilogy", description: "film series by someone" },
  ],
}

const tvmaze = [
  {
    score: 0.89,
    show: {
      id: 44933,
      url: "https://www.tvmaze.com/shows/44933/severance",
      name: "Severance",
      premiered: "2022-02-18",
      network: null,
      webChannel: { id: 310, name: "Apple TV" },
      externals: { tvrage: null, thetvdb: 371980, imdb: "tt11280740" },
      image: {
        medium: "https://static.tvmaze.com/uploads/images/medium_portrait/548/1371406.jpg",
        original: "https://static.tvmaze.com/uploads/images/original_untouched/548/1371406.jpg",
      },
    },
  },
  {
    score: 0.5,
    show: { id: 7, url: "http://www.tvmaze.com/shows/7/x", name: "No poster", premiered: null, image: null, externals: {} },
  },
]

describe("lookupUrl", () => {
  it("asks each source for only what the editor fills", () => {
    const book = lookupUrl("book", " Dune ")
    expect(book.origin + book.pathname).toBe("https://openlibrary.org/search.json")
    expect(book.searchParams.get("q")).toBe("Dune")
    expect(book.searchParams.get("fields")).toContain("cover_i")
    expect(lookupUrl("film", "Inception").searchParams.get("action")).toBe("wbsearchentities")
    expect(lookupUrl("series", "Severance").href).toBe("https://api.tvmaze.com/search/shows?q=Severance")
  })
})

describe("parseOpenLibrary", () => {
  it("reads title, first author, year, cover, link and page count", () => {
    const [dune, messiah, ...rest] = parseOpenLibrary(openLibrary)
    expect(dune).toEqual({
      key: "/works/OL893414W",
      title: "Dune",
      creator: "Frank Herbert",
      year: 1965,
      coverUrl: "https://covers.openlibrary.org/b/id/11481354-M.jpg",
      url: "https://openlibrary.org/works/OL893414W",
      totalPages: 604,
    })
    expect(messiah).toMatchObject({ coverUrl: "", totalPages: null })
    // Duplicates and untitled works are dropped.
    expect(rest).toEqual([])
  })

  it("refuses an answer of another shape", () => {
    expect(() => parseOpenLibrary({ error: "bad" })).toThrow()
  })
})

describe("readFilmDescription and parseWikidata", () => {
  it("reads the year and director from the short description", () => {
    expect(readFilmDescription("2010 film directed by Christopher Nolan")).toEqual({
      film: true,
      year: 2010,
      director: "Christopher Nolan",
    })
    expect(readFilmDescription("1999 American science fiction action film by the Wachowskis")).toMatchObject({ director: "the Wachowskis" })
    expect(readFilmDescription("book by S. D. Perry").film).toBe(false)
    expect(readFilmDescription("film series by someone").film).toBe(false)
  })

  it("keeps films only", () => {
    const results = parseWikidata(wikidata)
    expect(results.map((r) => r.key)).toEqual(["Q25188", "Q1"])
    expect(results[0]).toEqual({
      key: "Q25188",
      title: "Inception",
      creator: "Christopher Nolan",
      year: 2010,
      coverUrl: "",
      url: "https://www.wikidata.org/wiki/Q25188",
      totalPages: null,
    })
    expect(results[1]).toMatchObject({ year: 2014, creator: "" })
  })
})

describe("parseTvmaze", () => {
  it("reads name, premiere year, poster, channel and an IMDb link", () => {
    const [severance, plain] = parseTvmaze(tvmaze)
    expect(severance).toEqual({
      key: "44933",
      title: "Severance",
      creator: "Apple TV",
      year: 2022,
      coverUrl: "https://static.tvmaze.com/uploads/images/medium_portrait/548/1371406.jpg",
      url: "https://www.imdb.com/title/tt11280740/",
      totalPages: null,
    })
    // Never an http link or image.
    expect(plain).toMatchObject({ coverUrl: "", url: "", year: null })
  })

  it("routes by kind", () => {
    expect(parseLookup("series", tvmaze)).toHaveLength(2)
    expect(() => parseLookup("series", { not: "a list" })).toThrow()
  })
})
