import { sql } from "drizzle-orm"
import { boolean, check, date, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"

// Module: media (books & films: what the owner reads and watches). Private:
// there is no public read policy. The public /now page gets the site owner's
// in-progress items through app.now_media() (db/migrations/*_media_rls.sql),
// and only their kind, title, creator and cover. RLS, the updated_at trigger
// and grants live in that migration; Drizzle only describes the shape.

export const mediaKinds = ["book", "film", "series"] as const
export type MediaKind = (typeof mediaKinds)[number]

export const mediaStatuses = ["want", "in_progress", "done", "dropped"] as const
export type MediaStatus = (typeof mediaStatuses)[number]

export const MEDIA_TITLE_MAX = 300
export const MEDIA_CREATOR_MAX = 200
export const MEDIA_NOTES_MAX = 5000
/** Whole stars, 1 to 5. Null: not rated. */
export const MEDIA_RATING_MAX = 5

/**
 * One book, film or series. Dates are calendar days in the owner's zone:
 * `started_on` is set when it goes in progress, `finished_on` when it's done
 * (the year it counts towards). Books may track pages, series the season and
 * episode. `show_on_now` is on by default: an item in progress is listed on
 * /now until the owner hides it (or switches the section off).
 */
export const mediaItems = pgTable(
  "media_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .default(sql`app.current_user_id()`)
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: mediaKinds }).notNull(),
    status: text("status", { enum: mediaStatuses }).notNull().default("want"),
    title: text("title").notNull(),
    /** Author for books, director for films, creator or network for series. */
    creator: text("creator").notNull().default(""),
    /** Year of first publication or release. */
    year: integer("year"),
    /** An https image (Open Library, TVmaze or pasted). Empty: none. */
    coverUrl: text("cover_url").notNull().default(""),
    rating: integer("rating"),
    startedOn: date("started_on"),
    finishedOn: date("finished_on"),
    notes: text("notes").notNull().default(""),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    /** Goodreads, IMDb, ČSFD, Open Library… Empty: none. */
    url: text("url").notNull().default(""),
    currentPage: integer("current_page"),
    totalPages: integer("total_pages"),
    season: integer("season"),
    episode: integer("episode"),
    showOnNow: boolean("show_on_now").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("media_items_owner_status_idx").on(t.ownerId, t.status, t.updatedAt.desc()),
    index("media_items_owner_finished_idx").on(t.ownerId, t.finishedOn.desc()),
    index("media_items_tags_idx").using("gin", t.tags),
    check("media_items_kind_valid", sql`${t.kind} in ('book', 'film', 'series')`),
    check("media_items_status_valid", sql`${t.status} in ('want', 'in_progress', 'done', 'dropped')`),
    check("media_items_title_length", sql`char_length(${t.title}) between 1 and 300`),
    check("media_items_creator_length", sql`char_length(${t.creator}) <= 200`),
    check("media_items_year_range", sql`${t.year} is null or ${t.year} between -3000 and 2200`),
    check("media_items_cover_url", sql`${t.coverUrl} = '' or (${t.coverUrl} ~* '^https://' and char_length(${t.coverUrl}) <= 2048)`),
    check("media_items_url", sql`${t.url} = '' or (${t.url} ~* '^https?://' and char_length(${t.url}) <= 2048)`),
    check("media_items_rating_range", sql`${t.rating} is null or ${t.rating} between 1 and 5`),
    check("media_items_dates_order", sql`${t.startedOn} is null or ${t.finishedOn} is null or ${t.finishedOn} >= ${t.startedOn}`),
    check("media_items_notes_length", sql`char_length(${t.notes}) <= 5000`),
    check("media_items_tags_count", sql`cardinality(${t.tags}) <= 20`),
    check(
      "media_items_pages",
      sql`(${t.currentPage} is null or ${t.currentPage} between 0 and 100000) and (${t.totalPages} is null or ${t.totalPages} between 1 and 100000)`,
    ),
    check(
      "media_items_episodes",
      sql`(${t.season} is null or ${t.season} between 1 and 1000) and (${t.episode} is null or ${t.episode} between 0 and 100000)`,
    ),
  ],
)
