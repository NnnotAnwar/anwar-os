"use server"

import { revalidatePath, updateTag } from "next/cache"
import { z } from "zod"
import { actions, NoteMoveError, NoteSlugTakenError } from "./actions"
import { FilesError } from "@/modules/files/actions"
import { confirmImage, NotImageError, prepareImage } from "./images"
import {
  createNoteInput,
  noteCoverInput,
  moveNoteInput,
  noteIconInput,
  noteIdInput,
  noteIdsInput,
  notePublishingInput,
  pinNotesInput,
  PUBLIC_NOTES_TAG,
  setPinnedInput,
  updateNoteInput,
  type Note,
  type PageNode,
} from "./schema"

// Autosave and pinning don't revalidate: the editor owns its state while open, and
// the list and dashboard render per request, so they're fresh on the next visit.
// Re-rendering the route mid-typing would only risk remounting the editor.
// Published notes are the exception: their edits drop the public cache
// (PUBLIC_NOTES_TAG) so /writing and the feeds show them on the next load.

export type SaveResult =
  | { ok: true; id: string; updatedAt: string }
  /** `trashed`: the note was moved to the trash while open, so saving waits for a restore. */
  | { ok: false; error: string; trashed?: true }

function firstIssue(error: { issues: { message: string }[] }) {
  return error.issues[0]?.message ?? "Check the note and try again."
}

/** Creates without navigating: the editor swaps its URL in place and keeps typing. */
/** `id`: made by the editor, so a retry (or the offline outbox) can't create the note twice. */
export async function createNote(input: {
  id?: string
  title: string
  body: string
  parentId?: string | null
}): Promise<SaveResult> {
  const parsed = createNoteInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }

  try {
    const { id, updatedAt } = await actions.create.handler(parsed.data)
    return { ok: true, id, updatedAt }
  } catch {
    return { ok: false, error: "The note wasn't created. Check your connection; it retries on the next edit." }
  }
}

export async function saveNote(input: { id: string; title: string; body: string }): Promise<SaveResult> {
  const parsed = updateNoteInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }

  try {
    const { updated_at, isPublic } = await actions.update.handler(parsed.data)
    if (isPublic) updateTag(PUBLIC_NOTES_TAG)
    return { ok: true, id: parsed.data.id, updatedAt: updated_at }
  } catch (error) {
    // Deleted (or deleted elsewhere) while open: retrying won't help, so say so.
    if (error instanceof Error && error.message === "Note not found") {
      return { ok: false, trashed: true, error: "This note is in the trash, so changes can't be saved until it's restored." }
    }
    return { ok: false, error: "Changes weren't saved. Check your connection; they'll retry on the next edit." }
  }
}

export async function setNotePinned(input: { id: string; pinned: boolean }): Promise<void> {
  const parsed = setPinnedInput.safeParse(input)
  if (!parsed.success) return
  await actions.setPinned.handler(parsed.data)
}

/** The emoji before the title; "" removes it. */
export async function setNoteIcon(input: { id: string; icon: string }): Promise<BulkResult> {
  const parsed = noteIconInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.setIcon.handler(parsed.data)
    return { ok: true }
  } catch {
    return { ok: false, error: "The icon wasn't saved. Check your connection and try again." }
  }
}

/** The picture across the top: a Files picture's id (uploaded through prepare/confirmNoteImage), or null. */
export async function setNoteCover(input: { id: string; fileId: string | null }): Promise<BulkResult> {
  const parsed = noteCoverInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.setCover.handler(parsed.data)
    return { ok: true }
  } catch {
    return { ok: false, error: "The cover wasn't saved. Check your connection and try again." }
  }
}

/** Every page with where it sits, for the Move dialog. */
export async function listPages(): Promise<PageNode[]> {
  const notes = await actions.list.handler({ limit: 200 })
  return notes.map((n) => ({ id: n.id, title: n.title, icon: n.icon, parentId: n.parentId }))
}

/** Puts a note inside another one, or back at the top level (null). */
export async function moveNote(input: { id: string; parentId: string | null }): Promise<BulkResult> {
  const parsed = moveNoteInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.move.handler(parsed.data)
    revalidatePath("/app/notes", "layout")
    return { ok: true }
  } catch (error) {
    if (error instanceof NoteMoveError) return { ok: false, error: error.message }
    return { ok: false, error: "The note wasn't moved. Check your connection and try again." }
  }
}

export type BulkResult = { ok: true } | { ok: false; error: string }

/** Pins or unpins several notes at once (the list's swipe, menu and bulk bar). */
export async function pinNotes(input: { ids: string[]; pinned: boolean }): Promise<BulkResult> {
  const parsed = pinNotesInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    for (const id of parsed.data.ids) await actions.setPinned.handler({ id, pinned: parsed.data.pinned })
    revalidatePath("/app", "layout")
    return { ok: true }
  } catch {
    return { ok: false, error: "That didn't save. Check your connection and try again." }
  }
}

/**
 * Moves to the trash (with the pages inside). Runs when the Undo toast
 * expires; it never navigates, the page that asked has moved on already.
 * The trash page restores it later or deletes it for good.
 */
export async function deleteNotes(input: { ids: string[] }): Promise<BulkResult> {
  const parsed = noteIdsInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    for (const id of parsed.data.ids) await actions.delete.handler({ id })
    // One of them may have been published.
    updateTag(PUBLIC_NOTES_TAG)
    revalidatePath("/app", "layout")
    return { ok: true }
  } catch {
    return { ok: false, error: "The note wasn't deleted. Check your connection and try again." }
  }
}

/** Back from the trash, with the pages that went there with it. */
export async function restoreNote(input: { id: string }): Promise<BulkResult> {
  const parsed = noteIdInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    await actions.restore.handler(parsed.data)
    // It may have been published: back on /writing.
    updateTag(PUBLIC_NOTES_TAG)
    revalidatePath("/app", "layout")
    return { ok: true }
  } catch {
    return { ok: false, error: "The note wasn't restored. Check your connection and try again." }
  }
}

/** Deletes notes in the trash for good. */
export async function purgeNotes(input: { ids: string[] }): Promise<BulkResult> {
  const parsed = noteIdsInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    for (const id of parsed.data.ids) await actions.purge.handler({ id })
    revalidatePath("/app/notes/trash")
    return { ok: true }
  } catch {
    return { ok: false, error: "That didn't delete. Check your connection and try again." }
  }
}

export async function emptyNotesTrash(): Promise<BulkResult> {
  try {
    await actions.emptyTrash.handler(undefined)
    revalidatePath("/app/notes/trash")
    return { ok: true }
  } catch {
    return { ok: false, error: "The trash wasn't emptied. Check your connection and try again." }
  }
}

export type PublishingResult = { ok: true; note: Note } | { ok: false; error: string }

/**
 * Publish on /writing, take down, or change the address, summary or date. Drops
 * the public cache either way, so an unpublished note is gone from /writing,
 * the feeds and the sitemap on the next request.
 */
export async function setNotePublishing(input: unknown): Promise<PublishingResult> {
  const parsed = notePublishingInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    const note = await actions.setPublishing.handler(parsed.data)
    updateTag(PUBLIC_NOTES_TAG)
    return { ok: true, note }
  } catch (error) {
    if (error instanceof NoteSlugTakenError) return { ok: false, error: error.message }
    return { ok: false, error: "That didn't save. Check your connection and try again." }
  }
}

export type ImageResult<T> = { ok: true; value: T } | { ok: false; error: string }

const imageInput = z.object({ name: z.string().min(1).max(1000), size: z.number().int().min(0), type: z.string().max(200) })
const confirmImageInput = z.object({ key: z.string().min(1).max(200), name: z.string().min(1).max(1000), folderId: z.uuid() })

/** A picture for a note, step 1: a presigned PUT into Files → Notes. */
export async function prepareNoteImage(input: unknown): Promise<ImageResult<{ url: string; mime: string; key: string; folderId: string }>> {
  const parsed = imageInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return { ok: true, value: await prepareImage(parsed.data) }
  } catch (error) {
    if (error instanceof NotImageError) return { ok: false, error: error.message }
    // The files module's own checks (size, type) explain themselves.
    if (error instanceof FilesError) return { ok: false, error: error.message }
    return { ok: false, error: "The picture couldn't be uploaded. Try again." }
  }
}

/** Step 3: the uploaded picture is recorded in Files; its address goes into the note. */
export async function confirmNoteImage(input: unknown): Promise<ImageResult<{ id: string; url: string; name: string }>> {
  const parsed = confirmImageInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: firstIssue(parsed.error) }
  try {
    return { ok: true, value: await confirmImage(parsed.data) }
  } catch {
    return { ok: false, error: "The picture uploaded but wasn't saved. Try again." }
  }
}
