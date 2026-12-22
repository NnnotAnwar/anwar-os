import "server-only"
import { randomUUID } from "node:crypto"
import { and, eq, isNull } from "drizzle-orm"
import { asViewer, requireViewer } from "@/core/auth"
import { filesFiles, filesFolders } from "@/db/schema"
import { actions as files, FilesError } from "@/modules/files/actions"
import { buildStorageKey } from "@/modules/files/lib/keys"
import { putObject, removeObjects, storageConfigured, StorageNotConfiguredError } from "@/modules/files/lib/s3"
import { cleanFileName, isAllowedMime } from "@/modules/files/lib/validation"
import type { FileItem } from "@/modules/files/schema"
import { addTextRow } from "@/modules/files/text-actions"
import { queueFileText } from "@/modules/files/text-index"

// A purchase's receipt, invoice, warranty card and manual are Files items. An
// upload from the app goes through the files module's own two steps
// (presigned PUT to the private bucket, then confirm) into the top-level
// "Warranties" folder, made on first use. The expense bot's "🛡 Add warranty"
// hands over the receipt photo it already has: stored the same way, server
// side (like the review module's PDFs). Nothing here is public: downloads
// always go through /app/files/file/<id>/raw (session + RLS).

export const WARRANTIES_FOLDER = "Warranties"

/** The bot's photo: Telegram's limit for a photo is far below this. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024

export type PickableFile = { id: string; name: string; size: number; mime: string; folderName: string | null }

/** The id of Files → Warranties, created on first use. */
export async function warrantiesFolder(): Promise<string> {
  return asViewer(async (tx) => {
    const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, WARRANTIES_FOLDER))
    const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    if (found) return found.id
    // Sibling names are unique (nulls not distinct): a concurrent upload just finds it.
    await tx.insert(filesFolders).values({ name: WARRANTIES_FOLDER, parentId: null }).onConflictDoNothing()
    const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    return made!.id
  })
}

/** Step 1 of an upload from the app: a presigned PUT into Files → Warranties. */
export async function prepareFile(input: { name: string; size: number; type: string }) {
  const folderId = await warrantiesFolder()
  const prepared = await files.prepareUpload.handler({ ...input, folderId })
  return { ...prepared, folderId }
}

const toPickable = (file: FileItem, folderName: string | null = null): PickableFile => ({
  id: file.id,
  name: file.name,
  size: file.size,
  mime: file.mime,
  folderName,
})

/** Step 3: records the uploaded file (the files module checks size and type). */
export async function confirmFile(input: { key: string; name: string; folderId: string }): Promise<PickableFile> {
  return toPickable(await files.confirmUpload.handler(input), WARRANTIES_FOLDER)
}

/** Files to pick: matching `query` (name, description, tags), or the most recent ones. */
export async function findFiles(query: string): Promise<PickableFile[]> {
  if (query.trim()) {
    const hits = await files.search.handler({ query, limit: 30 })
    return hits.filter((hit) => hit.kind === "file").map((hit) => toPickable(hit as FileItem, hit.folderName))
  }
  const recent = await files.recent.handler({ limit: 30 })
  return recent.filter((item): item is FileItem => item.kind === "file").map((file) => toPickable(file))
}

/**
 * Stores bytes the server already holds (the bot's receipt photo) as a Files
 * item in Files → Warranties, tagged "receipt" and "warranty". Throws
 * StorageNotConfiguredError without object storage, FilesError for a type
 * Files doesn't take.
 */
export async function saveBytes(input: { name: string; bytes: Uint8Array; mime: string; description?: string }): Promise<PickableFile> {
  if (!storageConfigured()) throw new StorageNotConfiguredError()
  if (!isAllowedMime(input.mime)) throw new FilesError("That kind of file can't be kept in Files.")
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_PHOTO_BYTES) throw new FilesError("That photo is empty or too large.")
  const viewer = await requireViewer()
  const folderId = await warrantiesFolder()
  const key = buildStorageKey(viewer.id, randomUUID())
  await putObject(key, input.bytes, input.mime)
  let row: { id: string; name: string }
  try {
    row = await asViewer(async (tx) => {
      const [made] = await tx
        .insert(filesFiles)
        .values({
          name: cleanFileName(input.name, "Receipt"),
          sizeBytes: input.bytes.byteLength,
          mime: input.mime,
          storageKey: key,
          folderId,
          tags: ["receipt", "warranty"],
          description: input.description ?? "",
        })
        .returning({ id: filesFiles.id, name: filesFiles.name })
      // Read in the background like an upload's, so search finds the receipt by its text.
      await addTextRow(tx, made!.id, input.mime)
      return made!
    })
  } catch (error) {
    await removeObjects([key])
    throw error
  }
  queueFileText()
  return { id: row.id, name: row.name, size: input.bytes.byteLength, mime: input.mime, folderName: WARRANTIES_FOLDER }
}
