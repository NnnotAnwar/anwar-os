import "server-only"
import { and, eq, isNull } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { filesFolders } from "@/db/schema"
import { actions as files } from "@/modules/files/actions"
import type { FileItem } from "@/modules/files/schema"

// Receipts on a history entry are Files items. A photo taken from the Done
// sheet goes through the files module's own upload (presigned PUT to the
// private bucket, then confirm) into the top-level "Receipts" folder, made on
// first use. Nothing here is public: downloads always go through
// /app/files/file/<id>/raw (session + RLS).

export const RECEIPTS_FOLDER = "Receipts"

export type ReceiptFile = { id: string; name: string; size: number; mime: string; folderName: string | null }

/** The id of Files → Receipts, created on first use. */
async function receiptsFolder(): Promise<string> {
  return asViewer(async (tx) => {
    const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, RECEIPTS_FOLDER))
    const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    if (found) return found.id
    // Sibling names are unique (nulls not distinct): a concurrent upload just finds it.
    await tx.insert(filesFolders).values({ name: RECEIPTS_FOLDER, parentId: null }).onConflictDoNothing()
    const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    return made!.id
  })
}

export async function prepareReceipt(input: { name: string; size: number; type: string }) {
  const folderId = await receiptsFolder()
  const prepared = await files.prepareUpload.handler({ ...input, folderId })
  return { ...prepared, folderId }
}

const toReceipt = (file: FileItem, folderName: string | null = null): ReceiptFile => ({
  id: file.id,
  name: file.name,
  size: file.size,
  mime: file.mime,
  folderName,
})

export async function confirmReceipt(input: { key: string; name: string; folderId: string }): Promise<ReceiptFile> {
  return toReceipt(await files.confirmUpload.handler(input), RECEIPTS_FOLDER)
}

/** Files to pick: matching `query` (name, description, tags), or the most recent ones. */
export async function findReceipts(query: string): Promise<ReceiptFile[]> {
  if (query.trim()) {
    const hits = await files.search.handler({ query, limit: 30 })
    return hits.filter((hit) => hit.kind === "file").map((hit) => toReceipt(hit as FileItem, hit.folderName))
  }
  const recent = await files.recent.handler({ limit: 30 })
  return recent.filter((item): item is FileItem => item.kind === "file").map((file) => toReceipt(file))
}
