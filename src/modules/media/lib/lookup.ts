// Metadata lookups when adding a book, film or series: the request URLs and the
// parsers for each source's answer. Pure (no fetch), unit-tested in
// lookup.test.ts with trimmed real answers; the fetching is in ../lookup.ts.
//
//   Books   Open Library search (openlibrary.org/dev/docs/api/search): free,
//           no key. Title, first author, first publication year, cover
//           (covers.openlibrary.org by cover id) and the median page count.
//   Films   Wikidata's entity search (wbsearchentities): free, no key, CC0.
//           Only the label and the short description come back ("2010 film
//           directed by Christopher Nolan"); year and director are read from
//           that. No posters (Wikidata doesn't carry them): paste a cover URL.
//   Series  TVmaze's show search (tvmaze.com/api): free, no key, CC BY-SA
//           (credited under the results). Name, premiere year, poster, and an
//           IMDb link when TVmaze knows one.

import type { MediaCandidate, MediaKind } from "../schema"

export const LOOKUP_LIMIT = 6

export function lookupUrl(kind: MediaKind, query: string): URL {
  const q = query.trim()
  switch (kind) {
    case "book": {
      const url = new URL("https://openlibrary.org/search.json")
      url.search = new URLSearchParams({
        q,
        fields: "key,title,author_name,first_publish_year,cover_i,number_of_pages_median",
        limit: String(LOOKUP_LIMIT),
      }).toString()
      return url
    }
    case "film": {
      const url = new URL("https://www.wikidata.org/w/api.php")
      url.search = new URLSearchParams({
        action: "wbsearchentities",
        search: q,
        language: "en",
        uselang: "en",
        type: "item",
        limit: "20",
        format: "json",
      }).toString()
      return url
    }
    case "series": {
      const url = new URL("https://api.tvmaze.com/search/shows")
      url.search = new URLSearchParams({ q }).toString()
      return url
    }
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v)
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")
const int = (v: unknown, min: number, max: number) =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null

/** Only https images and links make it into a candidate. */
function https(v: unknown): string {
  if (typeof v !== "string") return ""
  try {
    const url = new URL(v)
    return url.protocol === "https:" && v.length <= 2048 ? url.href : ""
  } catch {
    return ""
  }
}

function dedupe(results: MediaCandidate[]): MediaCandidate[] {
  const seen = new Set<string>()
  return results.filter((r) => {
    if (!r.title || seen.has(r.key)) return false
    seen.add(r.key)
    return true
  })
}

export function parseOpenLibrary(json: unknown): MediaCandidate[] {
  if (!isObject(json) || !Array.isArray(json.docs)) throw new Error("Open Library answered in an unexpected shape")
  return dedupe(
    json.docs.filter(isObject).map((doc) => {
      const key = str(doc.key, 100)
      const cover = int(doc.cover_i, 1, Number.MAX_SAFE_INTEGER)
      const authors = Array.isArray(doc.author_name) ? doc.author_name : []
      return {
        key,
        title: str(doc.title, 300),
        creator: str(authors[0], 200),
        year: int(doc.first_publish_year, -3000, 2200),
        coverUrl: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : "",
        url: /^\/works\/OL\d+W$/.test(key) ? `https://openlibrary.org${key}` : "",
        totalPages: int(doc.number_of_pages_median, 1, 100_000),
      }
    }),
  ).slice(0, LOOKUP_LIMIT)
}

/** "2010 film directed by Christopher Nolan" → year 2010, Christopher Nolan. */
export function readFilmDescription(description: string): { film: boolean; year: number | null; director: string } {
  const film = /\bfilm\b/i.test(description) && !/\bfilm (series|festival|studio|award|director|critic)\b/i.test(description)
  const year = /^(\d{4})\b/.exec(description)
  const by = /\bfilm\b.*?\bby\s+(.+)$/i.exec(description)
  return {
    film,
    year: year ? Number(year[1]) : null,
    director: by ? by[1]!.trim().slice(0, 200) : "",
  }
}

export function parseWikidata(json: unknown): MediaCandidate[] {
  if (!isObject(json) || !Array.isArray(json.search)) throw new Error("Wikidata answered in an unexpected shape")
  return dedupe(
    json.search.filter(isObject).flatMap((hit) => {
      const id = str(hit.id, 20)
      const description = str(hit.description, 300)
      const film = readFilmDescription(description)
      if (!/^Q\d+$/.test(id) || !film.film) return []
      return [
        {
          key: id,
          title: str(hit.label, 300),
          creator: film.director,
          year: film.year,
          coverUrl: "",
          url: `https://www.wikidata.org/wiki/${id}`,
          totalPages: null,
        },
      ]
    }),
  ).slice(0, LOOKUP_LIMIT)
}

export function parseTvmaze(json: unknown): MediaCandidate[] {
  if (!Array.isArray(json)) throw new Error("TVmaze answered in an unexpected shape")
  return dedupe(
    json.flatMap((hit) => {
      if (!isObject(hit) || !isObject(hit.show)) return []
      const show = hit.show
      const id = int(show.id, 1, Number.MAX_SAFE_INTEGER)
      if (!id) return []
      const premiered = /^(\d{4})-/.exec(str(show.premiered, 20))
      const image = isObject(show.image) ? https(show.image.medium) || https(show.image.original) : ""
      const imdb = isObject(show.externals) ? str(show.externals.imdb, 20) : ""
      const channel = isObject(show.network) ? show.network : isObject(show.webChannel) ? show.webChannel : null
      return [
        {
          key: String(id),
          title: str(show.name, 300),
          creator: channel ? str(channel.name, 200) : "",
          year: premiered ? Number(premiered[1]) : null,
          coverUrl: image,
          url: /^tt\d+$/.test(imdb) ? `https://www.imdb.com/title/${imdb}/` : https(show.url),
          totalPages: null,
        },
      ]
    }),
  ).slice(0, LOOKUP_LIMIT)
}

export function parseLookup(kind: MediaKind, json: unknown): MediaCandidate[] {
  switch (kind) {
    case "book":
      return parseOpenLibrary(json)
    case "film":
      return parseWikidata(json)
    case "series":
      return parseTvmaze(json)
  }
}
