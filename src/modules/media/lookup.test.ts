import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("next/cache", () => ({ cacheLife: () => {} }))

const { lookupMedia } = await import("./lookup")

// The lookup client with fetch mocked: no network in tests.
describe("lookupMedia", () => {
  const fetchMock = vi.fn<typeof fetch>()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
    vi.spyOn(console, "warn").mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("asks Open Library for a book, with a timeout and a plain user agent, and parses the answer", async () => {
    fetchMock.mockResolvedValue(
      Response.json({ docs: [{ key: "/works/OL893414W", title: "Dune", author_name: ["Frank Herbert"], first_publish_year: 1965 }] }),
    )
    const found = await lookupMedia("book", "Dune")
    expect(found).toMatchObject({ source: "openlibrary", unavailable: false, results: [{ title: "Dune", creator: "Frank Herbert" }] })
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toMatch(/^https:\/\/openlibrary\.org\/search\.json\?q=dune&/)
    expect(init?.signal).toBeInstanceOf(AbortSignal)
    expect((init?.headers as Record<string, string>)["user-agent"]).toBe("anwar.os media lookup")
  })

  it("says unavailable instead of failing when the source errs, times out or answers oddly", async () => {
    fetchMock.mockResolvedValueOnce(new Response("busy", { status: 503 }))
    expect(await lookupMedia("film", "Inception")).toEqual({ source: "wikidata", results: [], unavailable: true })

    fetchMock.mockRejectedValueOnce(new DOMException("The operation timed out.", "TimeoutError"))
    expect(await lookupMedia("series", "Severance")).toEqual({ source: "tvmaze", results: [], unavailable: true })

    fetchMock.mockResolvedValueOnce(Response.json({ unexpected: true }))
    expect(await lookupMedia("series", "Severance")).toMatchObject({ unavailable: true })
  })
})
