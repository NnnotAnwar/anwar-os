import "server-only"
import { droppingPublicCache } from "@/core/public-cache"
import { and, desc, eq, isNotNull, isNull, like, ne, or, sql } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import { filesFiles, notesNotes } from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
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
  type TrashedNote,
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
/** Mine and not in the trash: what every action but the trash's own sees. */
const live = and(mine, isNull(notesNotes.deletedAt))

export class NoteMoveError extends Error {}

/** The page and the pages it sits inside, from the top down to it. Only the viewer's own. */
async function pagePath(tx: Tx, id: string): Promise<PageLink[]> {
  const rows = await tx.execute<{ id: string; title: string; icon: string }>(sql`
    with recursive chain as (
      select id, parent_id, title, icon, 0 as depth from notes_notes
      where id = ${id} and owner_id = app.current_user_id() and deleted_at is null
      union all
      select n.id, n.parent_id, n.title, n.icon, c.depth + 1
      from notes_notes n join chain c on n.id = c.parent_id
      where c.depth < 64 and n.owner_id = app.current_user_id() and n.deleted_at is null
    )
    select id, title, icon from chain order by depth desc`)
  return rows.map((r) => ({ id: r.id, title: r.title, icon: r.icon }))
}

/** The parent to use: the given one if it's the viewer's own note, else the top level. */
async function ownParent(tx: Tx, parentId: string | null | undefined) {
  if (!parentId) return null
  const [row] = await tx.select({ id: notesNotes.id }).from(notesNotes).where(and(live, eq(notesNotes.id, parentId)))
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
              live,
              pattern ? or(foldedLike(notesNotes.title, pattern), foldedLike(notesNotes.body, pattern)) : undefined,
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
        const [row] = await tx.select(noteColumns).from(notesNotes).where(and(live, eq(notesNotes.id, id)))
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
          .where(and(live, eq(notesNotes.id, id)))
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
        const [current] = await tx.select(noteColumns).from(notesNotes).where(and(live, eq(notesNotes.id, id)))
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
            .where(and(live, eq(notesNotes.id, id)))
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
        await tx.update(notesNotes).set({ pinned }).where(and(live, eq(notesNotes.id, id)))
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
          .where(and(live, eq(notesNotes.parentId, id)))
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
          .where(and(live, eq(notesNotes.id, id)))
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
          .where(and(live, eq(notesNotes.id, id)))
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
          .where(and(live, eq(notesNotes.id, id)))
          .returning({ id: notesNotes.id })
        if (!row) throw new Error("Note not found")
      }),
  }),
  delete: defineAction({
    description:
      "Move a note to the trash, with the pages inside it. It leaves /writing meanwhile; notes_restore brings it back, notes_purge deletes it for good.",
    kind: "write",
    input: noteIdInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        // The note and every live page inside it, all with one time stamp: restoring brings back that set.
        await tx.execute(sql`
          with recursive tree as (
            select id, 0 as depth from notes_notes
            where id = ${id} and owner_id = app.current_user_id() and deleted_at is null
            union all
            select n.id, t.depth + 1 from notes_notes n join tree t on n.parent_id = t.id
            where t.depth < 64 and n.owner_id = app.current_user_id() and n.deleted_at is null
          )
          update notes_notes set deleted_at = now() where id in (select id from tree)`)
      }),
  }),
  trash: defineAction({
    description:
      "List the notes in the trash, newest first: each one moved there (pages that went with it are counted, not listed).",
    kind: "read",
    input: z.object({}).optional(),
    handler: (): Promise<TrashedNote[]> =>
      asViewer(async (tx) => {
        const rows = await tx
          .select({
            id: notesNotes.id,
            title: notesNotes.title,
            icon: notesNotes.icon,
            parentId: notesNotes.parentId,
            deletedAt: notesNotes.deletedAt,
            // Exact, microseconds and all (a Date keeps milliseconds only).
            stamp: sql<string>`${notesNotes.deletedAt}::text`,
          })
          .from(notesNotes)
          .where(and(mine, isNotNull(notesNotes.deletedAt)))
          .orderBy(desc(notesNotes.deletedAt))
          .limit(1000)
        const stamp = new Map(rows.map((r) => [r.id, r.stamp]))
        // A page that went to the trash with its parent shows as part of that parent.
        const together = (r: (typeof rows)[number]) => r.parentId !== null && stamp.get(r.parentId) === r.stamp
        const groups = new Map<string, string[]>()
        for (const r of rows) {
          if (!together(r)) continue
          const list = groups.get(r.parentId!) ?? []
          list.push(r.id)
          groups.set(r.parentId!, list)
        }
        const inside = (id: string): number => (groups.get(id) ?? []).reduce((sum, child) => sum + 1 + inside(child), 0)
        return rows
          .filter((r) => !together(r))
          .map((r) => ({ id: r.id, title: r.title, icon: r.icon, deletedAt: r.deletedAt!.toISOString(), pagesInside: inside(r.id) }))
      }),
  }),
  restore: defineAction({
    description:
      "Bring a note back from the trash, with the pages that went there with it. If the page it sat in is still in the trash, it comes back at the top level.",
    kind: "write",
    input: noteIdInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        const [note] = await tx
          .select({ deletedAt: notesNotes.deletedAt, parentId: notesNotes.parentId })
          .from(notesNotes)
          .where(and(mine, eq(notesNotes.id, id), isNotNull(notesNotes.deletedAt)))
        if (!note) throw new Error("That note isn't in the trash.")
        // Compared in SQL: the stamp has microseconds, a JS Date only milliseconds.
        await tx.execute(sql`
          with recursive stamp as (
            select deleted_at from notes_notes where id = ${id} and owner_id = app.current_user_id()
          ), tree as (
            select id, 0 as depth from notes_notes where id = ${id} and owner_id = app.current_user_id()
            union all
            select n.id, t.depth + 1 from notes_notes n join tree t on n.parent_id = t.id
            where t.depth < 64 and n.owner_id = app.current_user_id() and n.deleted_at = (select deleted_at from stamp)
          )
          update notes_notes set deleted_at = null where id in (select id from tree)`)
        if (note.parentId && !(await ownParent(tx, note.parentId))) {
          await tx.update(notesNotes).set({ parentId: null }).where(and(mine, eq(notesNotes.id, id)))
        }
      }),
  }),
  purge: defineAction({
    description: "Delete a note in the trash for good, with the pages inside it. This can't be undone.",
    kind: "write",
    input: noteIdInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        const rows = await tx
          .delete(notesNotes)
          .where(and(mine, eq(notesNotes.id, id), isNotNull(notesNotes.deletedAt)))
          .returning({ id: notesNotes.id })
        if (!rows.length) throw new Error("That note isn't in the trash.")
      }),
  }),
  emptyTrash: defineAction({
    description: "Delete every note in the trash for good. This can't be undone.",
    kind: "write",
    input: z.object({}).optional(),
    handler: (): Promise<{ deleted: number }> =>
      asViewer(async (tx) => {
        const rows = await tx
          .delete(notesNotes)
          .where(and(mine, isNotNull(notesNotes.deletedAt)))
          .returning({ id: notesNotes.id })
        return { deleted: rows.length }
      }),
  }),
}, {
  // Autosave writes these on every pause in typing. A new note is never public,
  // and an edit only shows on /writing when the note is published; dropping the
  // tag anyway made Next re-render the editor's page after each save (a new
  // note's editor remounted mid-sentence when the URL swapped to its id).
  create: () => false,
  update: (result) => result.isPublic,
  // The public pages don't show or sort by pins.
  setPinned: () => false,
})
