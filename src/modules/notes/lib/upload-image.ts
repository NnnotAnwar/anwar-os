import { confirmNoteImage, prepareNoteImage } from "../server-actions"

/**
 * Uploads a picture into Files → Notes (presigned PUT, then confirm). Returns
 * the Files id and the address the note shows it from. Throws a readable error.
 */
export async function uploadNoteImage(file: File): Promise<{ id: string; url: string }> {
  const name = file.name || "Picture"
  const prepared = await prepareNoteImage({ name, size: file.size, type: file.type })
  if (!prepared.ok) throw new Error(prepared.error)
  const put = await fetch(prepared.value.url, { method: "PUT", headers: { "Content-Type": prepared.value.mime }, body: file })
  if (!put.ok) throw new Error(`Storage refused the picture (${put.status}).`)
  const confirmed = await confirmNoteImage({ key: prepared.value.key, name, folderId: prepared.value.folderId })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value
}

/** Where a Files picture is shown from (checks the session; never public). */
export const fileImageUrl = (fileId: string) => `/app/files/file/${fileId}/raw`
