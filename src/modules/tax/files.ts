import "server-only"
import { and, eq, isNull } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import type { Tx } from "@/db"
import { filesFolders } from "@/db/schema"
import { actions as files } from "@/modules/files/actions"
import type { FileItem } from "@/modules/files/schema"
import type { AttachedFile } from "./schema"

// The papers are Files items. An upload from the tax page goes through the
// files module's own upload (presigned PUT to the private bucket, then
// confirm) into Files → Taxes → <year>, made on first use. Nothing here is
// public: downloads always go through /app/files/file/<id>/raw (session + RLS).

export const TAXES_FOLDER = "Taxes"

/** Files → Taxes → <year>: its id, or null when it doesn't exist and `create` is false. */
export async function yearFolder(tx: Tx, year: number, create: boolean): Promise<string | null> {
  const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, TAXES_FOLDER))
  let [parent] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
  if (!parent) {
    if (!create) return null
    // Sibling names are unique (nulls not distinct): a concurrent upload just finds it.
    await tx.insert(filesFolders).values({ name: TAXES_FOLDER, parentId: null }).onConflictDoNothing()
    ;[parent] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
  }
  const child = and(eq(filesFolders.parentId, parent!.id), eq(filesFolders.name, String(year)))
  const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(child)
  if (found) return found.id
  if (!create) return null
  await tx.insert(filesFolders).values({ name: String(year), parentId: parent!.id }).onConflictDoNothing()
  const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(child)
  return made!.id
}

export async function prepareTaxUpload(year: number, input: { name: string; size: number; type: string }) {
  const folderId = (await asViewer((tx) => yearFolder(tx, year, true)))!
  return { ...(await files.prepareUpload.handler({ ...input, folderId })), folderId }
}

export const toAttached = (file: Pick<FileItem, "id" | "name" | "size" | "mime">): AttachedFile => ({
  id: file.id,
  name: file.name,
  size: file.size,
  mime: file.mime,
})

export type PickableFile = AttachedFile & { folderName: string | null }

/** The "Choose from Files" picker: matching files (name, description, tags), or the most recent ones. */
export async function findFiles(query: string): Promise<PickableFile[]> {
  if (query.trim()) {
    const hits = await files.search.handler({ query, limit: 30 })
    return hits.filter((hit) => hit.kind === "file").map((hit) => ({ ...toAttached(hit as FileItem), folderName: hit.folderName }))
  }
  const recent = await files.recent.handler({ limit: 30 })
  return recent.filter((item): item is FileItem => item.kind === "file").map((file) => ({ ...toAttached(file), folderName: null }))
}
