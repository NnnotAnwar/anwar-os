import "server-only"
import { and, eq, isNull } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { filesFolders } from "@/db/schema"
import { actions as files } from "@/modules/files/actions"

// Pictures added to a note go through the Files module's own upload (a
// presigned PUT to the private bucket, then confirm) into the top-level
// "Notes" folder in Files, made on first use, like documents' scans. The note
// links to /app/files/file/<id>/raw, which checks the session every time, so
// a note's pictures are never public, even on a published note.

/** Where a note's pictures land in Files. */
export const NOTES_FOLDER = "Notes"

/** The id of Files → Notes, created on first use. */
async function notesFolder(): Promise<string> {
  return asViewer(async (tx) => {
    const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, NOTES_FOLDER))
    const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    if (found) return found.id
    // Sibling names are unique (nulls not distinct): a concurrent upload just finds it.
    await tx.insert(filesFolders).values({ name: NOTES_FOLDER, parentId: null }).onConflictDoNothing()
    const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    return made!.id
  })
}

export class NotImageError extends Error {
  constructor() {
    super("Only pictures can go into a note: PNG, JPEG, GIF, WebP, HEIC or SVG.")
  }
}

export async function prepareImage(input: { name: string; size: number; type: string }) {
  if (!input.type.startsWith("image/")) throw new NotImageError()
  const folderId = await notesFolder()
  const prepared = await files.prepareUpload.handler({ ...input, folderId })
  return { ...prepared, folderId }
}

/** Records the uploaded picture; returns the address the note shows it from. */
export async function confirmImage(input: { key: string; name: string; folderId: string }) {
  const file = await files.confirmUpload.handler(input)
  return { id: file.id, url: `/app/files/file/${file.id}/raw`, name: file.name }
}
