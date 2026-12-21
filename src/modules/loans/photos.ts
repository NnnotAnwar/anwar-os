import "server-only"
import { and, eq, isNull } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { filesFolders } from "@/db/schema"
import { actions as files } from "@/modules/files/actions"
import { LOANS_FOLDER } from "./schema"

// A photo of what was lent or borrowed goes through the Files module's own
// upload (a presigned PUT to the private bucket, then confirm) into the
// top-level "Lent & borrowed" folder in Files, made on first use, like
// People's photos. Nothing here is public: the picture is always shown
// through /app/files/file/<id>/raw (session + RLS).

export class NotPhotoError extends Error {
  constructor() {
    super("A photo needs to be a picture: JPEG, PNG or WebP.")
  }
}

/** The id of Files → Lent & borrowed, created on first use. */
async function loansFolder(): Promise<string> {
  return asViewer(async (tx) => {
    const top = and(isNull(filesFolders.parentId), eq(filesFolders.name, LOANS_FOLDER))
    const [found] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    if (found) return found.id
    // Sibling names are unique (nulls not distinct): a concurrent upload just finds it.
    await tx.insert(filesFolders).values({ name: LOANS_FOLDER, parentId: null }).onConflictDoNothing()
    const [made] = await tx.select({ id: filesFolders.id }).from(filesFolders).where(top)
    return made!.id
  })
}

export async function preparePhoto(input: { name: string; size: number; type: string }) {
  if (!input.type.startsWith("image/") || input.type === "image/svg+xml") throw new NotPhotoError()
  const folderId = await loansFolder()
  const prepared = await files.prepareUpload.handler({ ...input, folderId })
  return { ...prepared, folderId }
}

export async function confirmPhoto(input: { key: string; name: string; folderId: string }): Promise<{ id: string }> {
  const file = await files.confirmUpload.handler(input)
  return { id: file.id }
}
