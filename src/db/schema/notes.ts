import { sql } from "drizzle-orm"
import { boolean, check, foreignKey, index, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { filesFiles } from "./files"

// Module: notes. RLS policies, triggers and grants live in the SQL migrations
// (the "read published" policy behind /writing: db/modules/notes.sql); Drizzle
// only describes the shape.
export const notesNotes = pgTable(
  "notes_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .default(sql`app.current_user_id()`)
      .references(() => user.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    pinned: boolean("pinned").notNull().default(false),
    /** An emoji shown before the title (empty: none). */
    icon: text("icon").notNull().default(""),
    /** A picture across the top, kept in Files (private; RLS checks it's the owner's own file). */
    /** The page this one sits inside (same owner); null at the top level. */
    parentId: uuid("parent_id"),
    coverFileId: uuid("cover_file_id").references(() => filesFiles.id, { onDelete: "set null" }),
    /** Published on /writing/<slug> while true (the site owner's notes only, RLS). */
    isPublic: boolean("is_public").notNull().default(false),
    slug: text("slug"),
    /** Optional summary for /writing and the feed; the body's start otherwise. */
    excerpt: text("excerpt").notNull().default(""),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    /** In the trash since then (with the pages inside it, same time); null while live. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The parent link includes owner_id, so a page can only sit inside its owner's own pages.
    unique("notes_notes_owner_id_key").on(t.ownerId, t.id),
    foreignKey({
      name: "notes_notes_parent_fk",
      columns: [t.ownerId, t.parentId],
      foreignColumns: [t.ownerId, t.id],
    }).onDelete("cascade"),
    index("notes_notes_owner_parent_idx").on(t.ownerId, t.parentId),
    index("notes_notes_trash_idx").on(t.ownerId, t.deletedAt.desc()).where(sql`${t.deletedAt} is not null`),
    check("notes_notes_not_own_parent", sql`${t.parentId} is distinct from ${t.id}`),
    index("notes_notes_owner_updated_idx").on(t.ownerId, t.pinned.desc(), t.updatedAt.desc()),
    uniqueIndex("notes_notes_owner_slug_key").on(t.ownerId, t.slug),
    index("notes_notes_published_idx").on(t.ownerId, t.publishedAt.desc()).where(sql`${t.isPublic}`),
    check("notes_notes_title_length", sql`char_length(${t.title}) between 1 and 200`),
    check("notes_notes_slug_format", sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(${t.slug}) <= 80`),
    check("notes_notes_icon_length", sql`char_length(${t.icon}) <= 16`),
    check("notes_notes_excerpt_length", sql`char_length(${t.excerpt}) <= 300`),
    check(
      "notes_notes_published_complete",
      sql`not ${t.isPublic} or (${t.slug} is not null and ${t.publishedAt} is not null)`,
    ),
  ],
)
