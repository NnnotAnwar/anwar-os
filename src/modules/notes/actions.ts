import "server-only"
import { droppingPublicCache } from "@/core/public-cache"
import { and, desc, eq, ilike, like, ne, or, sql } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { filesFiles, notesNotes } from "@/db/schema"
import { likeContains } from "@/lib/sql-like"
import { slugify } from "@/lib/tags"
import {
  PUBLIC_NOTES_TAG,
  createNoteInput,
  listNotesInput,
  moveNoteInput,
  noteCoverInput,
  noteIconInput,
  noteIdInput,
  notePublishingInput,
  setPinnedInput,
  updateNoteInput,
  type Note,
  type PageLink,
} from "./schema"

export const noteColumns = {
  id: notesNotes.id,
  title: notesNotes.title,
  body: notesNotes.body,
  pinned: notesNotes.pinned,
  icon: notesNotes.icon,
  coverFileId: notesNotes.coverFileId,
  parentId: notesNotes.parentId,
  isPublic: notesNotes.isPublic,
  slug: notesNotes.slug,
  excerpt: notesNotes.excerpt,
  publishedAt: notesNotes.publishedAt,
  updatedAt: notesNotes.updatedAt,
}

type Row = {
  id: string
  title: string
  body: string
  pinned: boolean
  icon: string
  coverFileId: string | null
  parentId: string | null
  isPublic: boolean
  slug: string | null
  excerpt: string
  publishedAt: Date | null
  updatedAt: Date
}

function toNote(row: Row): Note {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    pinned: row.pinned,
    icon: row.icon,
    coverFileId: row.coverFileId,
    parentId: row.parentId,
    updated_at: row.updatedAt.toISOString(),
    isPublic: row.isPublic,
    slug: row.slug,
    excerpt: row.excerpt,
    publishedAt: row.publishedAt?.toISOString() ?? null,
  }
}

// The "read published" policy lets everyone see the site owner's published
// notes, so private queries must also say "only mine" (same as links, ideas).
const mine = eq(notesNotes.ownerId, sql`app.current_user_id()`)

export class NoteMoveError extends Error {}

/** The page and the pages it sits inside, from the top down to it. Only the viewer's own. */
async function pagePath(tx: Tx, id: string): Promise<PageLink[]> {
  const rows = await tx.execute<{ id: string; title: string; icon: string }>(sql`
    with recursive chain as (
      select id, parent_id, title, icon, 0 as depth from notes_notes
      where id = ${id} and owner_id = app.current_user_id()
      union all
      select n.id, n.parent_id, n.title, n.icon, c.depth + 1
      from notes_notes n join chain c on n.id = c.parent_id
      where c.depth < 64 and n.owner_id = app.current_user_id()
    )
    select id, title, icon from chain order by depth desc`)
  return rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon }))
}

/** The parent to use: the given one if it's the viewer's own note, else the top level. */
async function ownParent(tx: Tx, parentId: string | null | undefined) {
  if (!parentId) return null
  const [row] = await tx.select({ id: notesNotes.id }).from(notesNotes).where(and(mine, eq(notesNotes.id, parentId)))
  return row ? row.id : null
}

export class NoteSlugTakenError extends Error {
  constructor() {
    super("Another published note already uses this address.")
  }
}

/** `base`, or `base-2`, `base-3`… whichever this owner hasn't used yet. */
async function freeSlug(tx: Tx, base: string, exceptId: string) {
  const rows = await tx
    .select({ slug: notesNotes.slug })
    .from(notesNotes)
    .where(and(mine, like(notesNotes.slug, `${base}%`), ne(notesNotes.id, exceptId)))
  const taken = new Set(rows.map((r) => r.slug))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`
}

function isUniqueViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23505" || e.cause?.code === "23505"
}

// Every action runs through asViewer(), so RLS scopes it to the signed-in user.
// The same definitions will back AI and MCP tools (phase 7).
export const actions = droppingPublicCache([PUBLIC_NOTES_TAG], {
  list: defineAction({
    description:
      "List the user's notes, pinned first, then most recently edited. Optionally filter by text in the title or body, or by pinned state.",
    kind: "read",
    input: listNotesInput,
    handler: ({ limit, query, pinned }): Promise<Note[]> =>
      asViewer(async (tx) => {
        const pattern = query ? likeContains(query) : null
        const rows = await tx
          .select(noteColumns)
          .from(notesNotes)
          .where(
            and(
              mine,
              pattern ? or(ilike(notesNotes.title, pattern), ilike(notesNotes.body, pattern)) : undefined,
              pinned === undefined ? undefined : eq(notesNotes.pinned, pinned),
            ),
          )
          .orderBy(desc(notesNotes.pinned), desc(notesNotes.updatedAt))
          .limit(limit)
        return rows.map(toNote)
      }),
  }),
  get: defineAction({
    description: "Get one note by id, including its full body. Returns null if it doesn't exist.",
    kind: "read",
    input: noteIdInput,
    handler: ({ id }): Promise<Note | null> =>
      asViewer(async (tx) => {
        const [row] = await tx.select(noteColumns).from(notesNotes).where(and(mine, eq(notesNotes.id, id)))
        return row ? toNote(row) : null
      }),
  }),
  create: defineAction({
    description: "Create a note with a title and an optional plain-text or markdown body.",
    kind: "write",
    input: createNoteInput,
    handler: (input): Promise<{ id: string; updatedAt: string }> =>
      asViewer(async (tx) => {
        // Idempotent with a client-made id: a retried offline note lands once.
        if (input.id) {
          const [existing] = await tx
            .select({ id: notesNotes.id, updatedAt: notesNotes.updatedAt })
            .from(notesNotes)
            .where(eq(notesNotes.id, input.id))
          if (existing) return { id: existing.id, updatedAt: existing.updatedAt.toISOString() }
        }
        // owner_id defaults to app.current_user_id(); RLS checks it matches.
        // A parent that's gone by now (deleted while this waited offline) means the top level.
        const parentId = await ownParent(tx, input.parentId)
        const [row] = await tx
          .insert(notesNotes)
          .values({ ...input, parentId })
          .returning({ id: notesNotes.id, updatedAt: notesNotes.updatedAt })
        return { id: row!.id, updatedAt: row!.updatedAt.toISOString() }
      }),
  }),
  update: defineAction({
    description: "Replace a note's title and body. A published note changes on /writing too.",
    kind: "write",
    input: updateNoteInput,
    handler: ({ id, title, body }): Promise<{ updated_at: string; isPublic: boolean }> =>
      asViewer(async (tx) => {
        const [row] = await tx
          .update(notesNotes)
          .set({ title, body })
          .where(and(mine, eq(notesNotes.id, id)))
          .returning({ updatedAt: notesNotes.updatedAt, isPublic: notesNotes.isPublic })
        if (!row) throw new Error("Note not found")
        return { updated_at: row.updatedAt.toISOString(), isPublic: row.isPublic }
      }),
  }),
  setPublishing: defineAction({
    description:
      "Publish a note on the public /writing page (and its RSS feed), or take it down. The address is derived from the title when empty; the date defaults to now on the first publish.",
    kind: "write",
    input: notePublishingInput,
    handler: ({ id, isPublic, slug, excerpt, publishedOn }): Promise<Note> =>
      asViewer(async (tx) => {
        const [current] = await tx.select(noteColumns).from(notesNotes).where(and(mine, eq(notesNotes.id, id)))
        if (!current) throw new Error("Note not found")
        // An address is kept once chosen, even while unpublished, so links survive a republish.
        const wanted = slug || current.slug || slugify(current.title) || "note"
        const nextSlug = slug ? slug : await freeSlug(tx, wanted, id)
        const publishedAt = publishedOn
          ? new Date(`${publishedOn}T12:00:00Z`)
          : (current.publishedAt ?? (isPublic ? new Date() : null))
        try {
          const [row] = await tx
            .update(notesNotes)
            .set({ isPublic, slug: nextSlug, excerpt, publishedAt })
            .where(and(mine, eq(notesNotes.id, id)))
            .returning(noteColumns)
          return toNote(row!)
        } catch (error) {
          if (isUniqueViolation(error)) throw new NoteSlugTakenError()
          throw error
        }
      }),
  }),
  setPinned: defineAction({
    description: "Pin a note to the top of the list and the dashboard, or unpin it.",
    kind: "write",
    input: setPinnedInput,
    handler: ({ id, pinned }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.update(notesNotes).set({ pinned }).where(and(mine, eq(notesNotes.id, id)))
      }),
  }),
  family: defineAction({
    description:
      "The pages a note sits inside (from the top level down) and the pages directly inside it. Notes can nest like pages.",
    kind: "read",
    input: noteIdInput,
    handler: ({ id }): Promise<{ ancestors: PageLink[]; children: PageLink[] }> =>
      asViewer(async (tx) => {
        const path = await pagePath(tx, id)
        const children = await tx
          .select({ id: notesNotes.id, title: notesNotes.title, icon: notesNotes.icon })
          .from(notesNotes)
          .where(and(mine, eq(notesNotes.parentId, id)))
          .orderBy(notesNotes.createdAt)
        return { ancestors: path.slice(0, -1), children }
      }),
  }),
  move: defineAction({
    description:
      "Put a note inside another note (parentId), or back at the top level (null). A note can't go inside itself or a page inside it.",
    kind: "write",
    input: moveNoteInput,
    handler: ({ id, parentId }): Promise<void> =>
      asViewer(async (tx) => {
        if (parentId) {
          const path = await pagePath(tx, parentId)
          if (!path.length) throw new NoteMoveError("That page no longer exists.")
          if (path.some((p) => p.id === id)) throw new NoteMoveError("A page can't go inside itself.")
        }
        const [row] = await tx
          .update(notesNotes)
          .set({ parentId })
          .where(and(mine, eq(notesNotes.id, id)))
          .returning({ id: notesNotes.id })
        if (!row) throw new NoteMoveError("Note not found")
      }),
  }),
  setIcon: defineAction({
    description: "Set the emoji shown before a note's title, or remove it with an empty string.",
    kind: "write",
    input: noteIconInput,
    handler: ({ id, icon }): Promise<void> =>
      asViewer(async (tx) => {
        const [row] = await tx
          .update(notesNotes)
          .set({ icon })
          .where(and(mine, eq(notesNotes.id, id)))
          .returning({ id: notesNotes.id })
        if (!row) throw new Error("Note not found")
      }),
  }),
  setCover: defineAction({
    description:
      "Set a note's cover picture to one of the user's pictures in Files (by file id), or remove it with null.",
    kind: "write",
    input: noteCoverInput,
    handler: ({ id, fileId }): Promise<void> =>
      asViewer(async (tx) => {
        if (fileId) {
          const [file] = await tx.select({ mime: filesFiles.mime }).from(filesFiles).where(eq(filesFiles.id, fileId))
          if (!file?.mime.startsWith("image/")) throw new Error("The cover has to be a picture from Files.")
        }
        const [row] = await tx
          .update(notesNotes)
          .set({ coverFileId: fileId })
          .where(and(mine, eq(notesNotes.id, id)))
          .returning({ id: notesNotes.id })
        if (!row) throw new Error("Note not found")
      }),
  }),
  delete: defineAction({
    description: "Permanently delete one of the user's notes by id (a published note leaves /writing too).",
    kind: "write",
    input: noteIdInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.delete(notesNotes).where(and(mine, eq(notesNotes.id, id)))
      }),
  }),
})
