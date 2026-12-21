// Uploading a photo of what was lent from the browser: shrunk to a JPEG first
// (a phone photo never needs 12 MP here, and re-encoding drops the EXIF
// location), then a presigned PUT straight to object storage, then the server
// records it in Files → Lent & borrowed.
import { resizeImage } from "@/lib/image-resize"
import { confirmPhotoUpload, preparePhotoUpload } from "../server-actions"

const PHOTO_SIDE = 1600

function toFile(base64: string, name: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  return new File([bytes], name, { type: "image/jpeg" })
}

/** Uploads a photo into Files → Lent & borrowed; throws an Error with a message people can read. */
export async function uploadPhoto(picked: File): Promise<{ id: string }> {
  if (!picked.type.startsWith("image/") || picked.type === "image/svg+xml") throw new Error("Choose a photo: JPEG, PNG or WebP.")
  const small = await resizeImage(picked, { maxSide: PHOTO_SIDE, maxBytes: 900_000 })
  const name = `${picked.name.replace(/\.[^.]+$/, "") || "photo"}.jpg`
  const file = toFile(small.base64, name)
  const prepared = await preparePhotoUpload({ name, size: file.size, type: file.type })
  if (!prepared.ok) throw new Error(prepared.error)
  const response = await fetch(prepared.value.url, { method: "PUT", headers: { "Content-Type": prepared.value.mime }, body: file }).catch(() => {
    throw new Error("The upload was interrupted. Check your connection and try again.")
  })
  if (!response.ok) throw new Error(`Storage refused the upload (${response.status}).`)
  const confirmed = await confirmPhotoUpload({ key: prepared.value.key, name, folderId: prepared.value.folderId })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value
}
