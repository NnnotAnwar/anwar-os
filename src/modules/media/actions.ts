import "server-only"
import { and, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { droppingPublicCache } from "@/core/public-cache"
import type { Tx } from "@/db"
import { mediaItems as m } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { todayIn } from "@/modules/budget/lib/dates"
import { NOW_PUBLIC_TAG } from "@/modules/now/schema"
import { datesFor, notesKeepingFinish } from "./lib/dates"
import { lookupMedia } from "./lookup"
import {
  createMediaInput,
  listedOnNow,
  listMediaInput,
  lookupMediaInput,
  MEDIA_NOTES_MAX,
  mediaIdInput,
  mediaStatuses,
  searchMediaInput,
  setMediaOnNowInput,
  setMediaProgressInput,
  setMediaStatusInput,
  updateMediaInput,
  type MediaItem,
  type MediaKind,
  type MediaLookup,
  type MediaStats,
  type MediaStatus,
} from "./schema"

/** A message the UI and the bot can show as is. */
export class MediaInputError extends Error {}
/** The item an update was for was deleted (src/lib/item-gone.ts). */
export class MediaGoneError extends MediaInputError {}

const GONE = "That item no longer exists."

const columns = {
  id: m.id,
  kind: m.kind,
  status: m.status,
  title: m.title,
  creator: m.creator,
  year: m.year,
  coverUrl: m.coverUrl,
  rating: m.rating,
  startedOn: m.startedOn,
  finishedOn: m.finishedOn,
  notes: m.notes,
  tags: m.tags,
  url: m.url,
  currentPage: m.currentPage,
  totalPages: m.totalPages,
  season: m.season,
  episode: m.episode,
  showOnNow: m.showOnNow,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
}

type Row = Omit<MediaItem, "createdAt" | "updatedAt"> & { createdAt: Date; updatedAt: Date }

function toItem(row: Row): MediaItem {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() }
}

/** In progress first, then want, done, dropped; the latest start or finish first within each. */
const statusOrder = sql`array_position(array['in_progress', 'want', 'done', 'dropped'], ${m.status})`

async function selectItems(tx: Tx, where: SQL | undefined, limit = 100) {
  const rows = await tx
    .select(columns)
    .from(m)
    .where(where)
    .orderBy(statusOrder, sql`coalesce(${m.finishedOn}, ${m.startedOn}) desc nulls last`, desc(m.updatedAt))
    .limit(limit)
  return rows.map(toItem)
}

function matching(query: string) {
  const pattern = likeContains(query)
  return or(
    foldedLike(m.title, pattern),
    foldedLike(m.creator, pattern),
    foldedLike(m.notes, pattern),
    sql`app.search_fold(array_to_string(${m.tags}, ' ')) like app.search_fold(${pattern})`,
  )
}

async function viewerToday() {
  const viewer = await requireViewer()
  return todayIn(viewer.timezone)
}

/** The item's /now-relevant state before a change. Null: not the viewer's or gone. */
async function before(tx: Tx, id: string) {
  const [row] = await tx
    .select({
      status: m.status,
      showOnNow: m.showOnNow,
      startedOn: m.startedOn,
      finishedOn: m.finishedOn,
      episode: m.episode,
      kind: m.kind,
      notes: m.notes,
    })
    .from(m)
    .where(eq(m.id, id))
    .for("update")
  return row ?? null
}

/**
 * The dates (and notes) a move to `status` writes. Starting a finished item
 * again keeps its old finish as a line in the notes. Setting the status it
 * already has (rating something done) fills in no dates.
 */
function moveTo(status: MediaStatus, was: NonNullable<Awaited<ReturnType<typeof before>>>, today: string) {
  if (status === was.status) return {}
  const dates = datesFor(status, was, today)
  const notes = notesKeepingFinish(was.notes, was.kind, was, dates, MEDIA_NOTES_MAX)
  return { ...dates, ...(notes !== was.notes ? { notes } : {}) }
}

/**
 * Writes say whether /now could have changed (`nowPage`: the item is or was
 * listed there), so adding a book to "Want" doesn't drop the public page's
 * cache and re-render the editor for nothing.
 */
type NowAware = { nowPage: boolean }

export const actions = droppingPublicCache(
  [NOW_PUBLIC_TAG],
  {
    list: defineAction({
      description:
        "List the user's books, films and series (what they read and watch). Filter by status (want, in_progress, done, dropped), kind (book, film, series), text in the title, author/director, notes or tags, a tag, or the year done items were finished. In progress first, then want, done and dropped; the latest started or finished first.",
      kind: "read",
      input: listMediaInput,
      handler: ({ status, kind, query, tag, year, limit }): Promise<MediaItem[]> =>
        asViewer((tx) =>
          selectItems(
            tx,
            and(
              status?.length ? inArray(m.status, status) : undefined,
              kind?.length ? inArray(m.kind, kind) : undefined,
              query ? matching(query) : undefined,
              tag ? sql`${tag.toLowerCase()} = any(${m.tags})` : undefined,
              year ? sql`extract(year from ${m.finishedOn}) = ${year}` : undefined,
            ),
            limit,
          ),
        ),
    }),
    search: defineAction({
      description: "Find books, films and series by text in the title, author/director, notes or tags.",
      kind: "read",
      input: searchMediaInput,
      handler: ({ query, limit }): Promise<MediaItem[]> => asViewer((tx) => selectItems(tx, matching(query), limit)),
    }),
    get: defineAction({
      description: "Get one book, film or series with its notes, rating, dates and progress. Returns null if it doesn't exist.",
      kind: "read",
      input: mediaIdInput,
      handler: ({ id }): Promise<MediaItem | null> =>
        asViewer(async (tx) => (await selectItems(tx, eq(m.id, id), 1))[0] ?? null),
    }),
    stats: defineAction({
      description:
        "How many books, films and series the user finished per year (by finish date, newest year first), and how many items have each status.",
      kind: "read",
      input: z.object({}),
      handler: (): Promise<MediaStats> =>
        asViewer(async (tx) => {
          const perYear = await tx
            .select({ year: sql<number>`extract(year from ${m.finishedOn})::int`, kind: m.kind, count: sql<number>`count(*)::int` })
            .from(m)
            .where(and(eq(m.status, "done"), sql`${m.finishedOn} is not null`))
            .groupBy(sql`1`, m.kind)
          const perStatus = await tx
            .select({ status: m.status, count: sql<number>`count(*)::int` })
            .from(m)
            .groupBy(m.status)
          const years = new Map<number, MediaStats["years"][number]>()
          for (const row of perYear) {
            const entry = years.get(row.year) ?? { year: row.year, book: 0, film: 0, series: 0 }
            entry[row.kind as MediaKind] = Number(row.count)
            years.set(row.year, entry)
          }
          const statuses = Object.fromEntries(mediaStatuses.map((s) => [s, 0])) as Record<MediaStatus, number>
          for (const row of perStatus) statuses[row.status as MediaStatus] = Number(row.count)
          return { years: [...years.values()].sort((a, b) => b.year - a.year), statuses }
        }),
    }),
    lookup: defineAction({
      description:
        "Look up a book (Open Library), film (Wikidata) or series (TVmaze) by title to get its author or director, year, cover and link before adding it. Returns up to 6 matches; unavailable: true when the source can't be reached.",
      kind: "read",
      input: lookupMediaInput,
      handler: ({ kind, query }): Promise<MediaLookup> => lookupMedia(kind, query),
    }),
    create: defineAction({
      description:
        "Add a book, film or series. Only kind and title are required; status defaults to want. Starting it (in_progress) dates it today and finishing it (done) too, unless startedOn / finishedOn are given. Rating is 1–5 stars. Books can track currentPage / totalPages, series season / episode. In-progress items show on the public /now page (title, author, cover only) unless showOnNow is false.",
      kind: "write",
      input: createMediaInput,
      handler: async (input): Promise<{ id: string; updatedAt: string } & NowAware> => {
        const dates = datesFor(input.status, input, await viewerToday())
        return asViewer(async (tx) => {
          const [row] = await tx
            .insert(m)
            .values({ ...input, ...dates })
            .returning({ id: m.id, updatedAt: m.updatedAt, status: m.status, showOnNow: m.showOnNow })
          return { id: row!.id, updatedAt: row!.updatedAt.toISOString(), nowPage: listedOnNow(row!) }
        })
      },
    }),
    update: defineAction({
      description:
        "Replace every field of a book, film or series (kind, status, title, creator, year, coverUrl, rating, startedOn, finishedOn, notes, tags, url, currentPage, totalPages, season, episode). Get it first and send back what shouldn't change.",
      kind: "write",
      input: updateMediaInput,
      handler: ({ id, ...fields }): Promise<{ updatedAt: string } & NowAware> =>
        asViewer(async (tx) => {
          const was = await before(tx, id)
          if (!was) throw new MediaGoneError(GONE)
          const [row] = await tx
            .update(m)
            .set(fields)
            .where(eq(m.id, id))
            .returning({ updatedAt: m.updatedAt, status: m.status, showOnNow: m.showOnNow })
          return { updatedAt: row!.updatedAt.toISOString(), nowPage: listedOnNow(was) || listedOnNow(row!) }
        }),
    }),
    setStatus: defineAction({
      description:
        "Move a book, film or series to want, in_progress (dated today unless it has a start date), done (dated today unless it has a finish date) or dropped. With done, optionally rate it 1–5 stars; done again on something done only rates it, no new dates. Starting a finished item again clears its finish date and adds it to the notes.",
      kind: "write",
      input: setMediaStatusInput,
      handler: async ({ id, status, rating }): Promise<{ item: MediaItem } & NowAware> => {
        const today = await viewerToday()
        return asViewer(async (tx) => {
          const was = await before(tx, id)
          if (!was) throw new MediaInputError(GONE)
          await tx
            .update(m)
            .set({ status, ...moveTo(status, was, today), ...(rating !== undefined ? { rating } : {}) })
            .where(eq(m.id, id))
          const [item] = await selectItems(tx, eq(m.id, id), 1)
          return { item: item!, nowPage: listedOnNow(was) || listedOnNow(item!) }
        })
      },
    }),
    setProgress: defineAction({
      description:
        "Log where the user is: the page of a book (currentPage, optionally totalPages) or the season and episode of a series. Something still on the want list moves to in progress, dated today.",
      kind: "write",
      input: setMediaProgressInput,
      handler: async ({ id, ...progress }): Promise<{ item: MediaItem } & NowAware> => {
        const today = await viewerToday()
        return asViewer(async (tx) => {
          const was = await before(tx, id)
          if (!was) throw new MediaInputError(GONE)
          const starts = was.status === "want"
          await tx
            .update(m)
            .set({ ...progress, ...(starts ? { status: "in_progress" as const, ...moveTo("in_progress", was, today) } : {}) })
            .where(eq(m.id, id))
          const [item] = await selectItems(tx, eq(m.id, id), 1)
          return { item: item!, nowPage: listedOnNow(was) || listedOnNow(item!) }
        })
      },
    }),
    setShowOnNow: defineAction({
      description:
        "Show or hide an item on the public /now page. In-progress items are listed there (title, author or director, cover; never notes or rating) unless hidden here.",
      kind: "write",
      input: setMediaOnNowInput,
      handler: ({ id, value }): Promise<{ showOnNow: boolean } & NowAware> =>
        asViewer(async (tx) => {
          const [row] = await tx
            .update(m)
            .set({ showOnNow: value })
            .where(eq(m.id, id))
            .returning({ showOnNow: m.showOnNow, status: m.status })
          if (!row) throw new MediaInputError(GONE)
          return { showOnNow: row.showOnNow, nowPage: row.status === "in_progress" }
        }),
    }),
    delete: defineAction({
      description: "Permanently delete a book, film or series from the user's list.",
      kind: "write",
      input: mediaIdInput,
      handler: ({ id }): Promise<NowAware> =>
        asViewer(async (tx) => {
          const was = await before(tx, id)
          if (!was) return { nowPage: false }
          await tx.delete(m).where(eq(m.id, id))
          return { nowPage: listedOnNow(was) }
        }),
    }),
  },
  {
    create: (r) => r.nowPage,
    update: (r) => r.nowPage,
    setStatus: (r) => r.nowPage,
    setProgress: (r) => r.nowPage,
    setShowOnNow: (r) => r.nowPage,
    delete: (r) => r.nowPage,
  },
)
