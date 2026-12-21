import { z } from "zod"
import {
  MEDIA_CREATOR_MAX,
  MEDIA_NOTES_MAX,
  MEDIA_RATING_MAX,
  MEDIA_TITLE_MAX,
  mediaKinds,
  mediaStatuses,
  type MediaKind,
  type MediaStatus,
} from "@/db/schema/media"
import { isIsoDay } from "@/modules/documents/lib/dates"
import { normalizeUrl, parseTags } from "@/modules/links/schema"

export { MEDIA_CREATOR_MAX, MEDIA_NOTES_MAX, MEDIA_RATING_MAX, MEDIA_TITLE_MAX, mediaKinds, mediaStatuses, type MediaKind, type MediaStatus }

export const mediaKindLabels: Record<MediaKind, { one: string; many: string }> = {
  book: { one: "Book", many: "Books" },
  film: { one: "Film", many: "Films" },
  series: { one: "Series", many: "Series" },
}

/** For Telegram cards and ⌘K. */
export const mediaKindEmoji: Record<MediaKind, string> = { book: "📖", film: "🎬", series: "📺" }

export const mediaStatusLabels: Record<MediaStatus, string> = {
  want: "Want",
  in_progress: "In progress",
  done: "Done",
  dropped: "Dropped",
}

/** "Reading" for a book, "Watching" for the rest: the in-progress word per kind. */
export function inProgressVerb(kind: MediaKind) {
  return kind === "book" ? "Reading" : "Watching"
}

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-24.")

/** "" or a web address; "imdb.com/title/tt1375666" gets its https:// back. */
const linkField = z
  .string()
  .trim()
  .max(2048, "Keep the link under 2048 characters.")
  .transform((raw, ctx) => {
    if (!raw) return ""
    const url = normalizeUrl(raw)
    if (!url) {
      ctx.addIssue({ code: "custom", message: "Paste a full web address, e.g. https://www.csfd.cz/film/…" })
      return z.NEVER
    }
    return url
  })

/** "" or an https image; plain http would be blocked as mixed content on the site. */
const coverField = z
  .string()
  .trim()
  .max(2048, "Keep the cover address under 2048 characters.")
  .transform((raw, ctx) => {
    if (!raw) return ""
    const url = normalizeUrl(raw)
    if (!url || !url.startsWith("https://")) {
      ctx.addIssue({ code: "custom", message: "Use an https:// image address for the cover." })
      return z.NEVER
    }
    return url
  })

const tagsField = z.union([z.string().max(1000), z.array(z.string().max(100)).max(50)]).transform(parseTags)

const count = (min: number, max: number) => z.number().int().min(min).max(max)

export const mediaFields = {
  kind: z.enum(mediaKinds, { error: "Pick a book, film or series." }),
  status: z.enum(mediaStatuses),
  title: z
    .string()
    .trim()
    .min(1, "Give it a title.")
    .max(MEDIA_TITLE_MAX, `Keep the title under ${MEDIA_TITLE_MAX} characters.`),
  creator: z.string().trim().max(MEDIA_CREATOR_MAX, `Keep the author or director under ${MEDIA_CREATOR_MAX} characters.`),
  year: count(-3000, 2200).nullable(),
  coverUrl: coverField,
  rating: count(1, MEDIA_RATING_MAX).nullable(),
  startedOn: isoDay.nullable(),
  finishedOn: isoDay.nullable(),
  notes: z.string().trim().max(MEDIA_NOTES_MAX, `Keep the notes under ${MEDIA_NOTES_MAX} characters.`),
  tags: tagsField,
  url: linkField,
  currentPage: count(0, 100_000).nullable(),
  totalPages: count(1, 100_000).nullable(),
  season: count(1, 1000).nullable(),
  episode: count(0, 100_000).nullable(),
}

type DatesLike = { startedOn?: string | null; finishedOn?: string | null }
const datesInOrder = (v: DatesLike) => !v.startedOn || !v.finishedOn || v.finishedOn >= v.startedOn
const DATES_MESSAGE = { message: "The finish date can't be before the start date.", path: ["finishedOn"] }

export const createMediaInput = z
  .object({
    kind: mediaFields.kind,
    title: mediaFields.title,
    /** Default "want". In progress starts today and done finishes today unless dates are given. */
    status: mediaFields.status.default("want"),
    creator: mediaFields.creator.default(""),
    year: mediaFields.year.default(null),
    coverUrl: mediaFields.coverUrl.default(""),
    rating: mediaFields.rating.default(null),
    startedOn: mediaFields.startedOn.default(null),
    finishedOn: mediaFields.finishedOn.default(null),
    notes: mediaFields.notes.default(""),
    tags: tagsField.default([]),
    url: mediaFields.url.default(""),
    currentPage: mediaFields.currentPage.default(null),
    totalPages: mediaFields.totalPages.default(null),
    season: mediaFields.season.default(null),
    episode: mediaFields.episode.default(null),
    /** Listed on /now while in progress. Default on. */
    showOnNow: z.boolean().default(true),
  })
  .refine(datesInOrder, DATES_MESSAGE)

export const updateMediaInput = z.object({ id: z.uuid(), ...mediaFields }).refine(datesInOrder, DATES_MESSAGE)

export const mediaIdInput = z.object({ id: z.uuid() })

export const listMediaInput = z.object({
  status: z.array(z.enum(mediaStatuses)).optional(),
  kind: z.array(z.enum(mediaKinds)).optional(),
  /** Text in the title, author or director, notes or tags. */
  query: z.string().trim().max(100).optional(),
  tag: z.string().trim().max(32).optional(),
  /** Done items finished in this year. */
  year: count(1900, 2200).optional(),
  limit: z.number().int().min(1).max(500).default(100),
})

export const searchMediaInput = z.object({
  query: z.string().trim().min(1).max(100),
  limit: z.number().int().min(1).max(50).default(10),
})

export const setMediaStatusInput = z.object({
  id: z.uuid(),
  status: z.enum(mediaStatuses),
  /** With "done": the rating, 1–5 stars. Omit to keep it; null clears it. */
  rating: mediaFields.rating.optional(),
})

export const setMediaProgressInput = z
  .object({
    id: z.uuid(),
    currentPage: mediaFields.currentPage.optional(),
    totalPages: mediaFields.totalPages.optional(),
    season: mediaFields.season.optional(),
    episode: mediaFields.episode.optional(),
  })
  .refine(
    (v) => [v.currentPage, v.totalPages, v.season, v.episode].some((x) => x !== undefined),
    "Give a page, a page count, a season or an episode.",
  )

export const setMediaOnNowInput = z.object({ id: z.uuid(), value: z.boolean() })

export const lookupMediaInput = z.object({
  kind: z.enum(mediaKinds),
  query: z.string().trim().min(2, "Type at least two letters.").max(200),
})

export type MediaItem = {
  id: string
  kind: MediaKind
  status: MediaStatus
  title: string
  creator: string
  year: number | null
  coverUrl: string
  rating: number | null
  /** YYYY-MM-DD in the owner's calendar. */
  startedOn: string | null
  finishedOn: string | null
  notes: string
  tags: string[]
  url: string
  currentPage: number | null
  totalPages: number | null
  season: number | null
  episode: number | null
  /** Listed on /now while in progress (unless the section is off). */
  showOnNow: boolean
  createdAt: string
  updatedAt: string
}

/** Done items per kind in one year (by finish date). */
export type MediaYearCount = { year: number; book: number; film: number; series: number }

export type MediaStats = {
  /** Newest year first; only years with something done. */
  years: MediaYearCount[]
  statuses: Record<MediaStatus, number>
}

/** One match from a metadata lookup, ready to fill the editor. */
export type MediaCandidate = {
  /** Stable within the source, e.g. /works/OL893414W. */
  key: string
  title: string
  creator: string
  year: number | null
  coverUrl: string
  url: string
  totalPages: number | null
}

export type MediaLookupSource = "openlibrary" | "wikidata" | "tvmaze"

export type MediaLookup = {
  source: MediaLookupSource
  results: MediaCandidate[]
  /** Set when the source couldn't be reached; manual entry still works. */
  unavailable: boolean
}

/** Where each kind is looked up, and what the editor credits. */
export const lookupSources: Record<MediaKind, { source: MediaLookupSource; name: string; href: string; licence: string }> = {
  book: { source: "openlibrary", name: "Open Library", href: "https://openlibrary.org", licence: "" },
  film: { source: "wikidata", name: "Wikidata", href: "https://www.wikidata.org", licence: "CC0" },
  series: { source: "tvmaze", name: "TVmaze", href: "https://www.tvmaze.com", licence: "CC BY-SA" },
}

/** Whether an item is listed on /now as it stands (the section switch aside). */
export function listedOnNow(item: { status: MediaStatus; showOnNow: boolean }) {
  return item.status === "in_progress" && item.showOnNow
}
