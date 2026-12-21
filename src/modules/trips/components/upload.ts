// Uploading from a trip's page: a presigned PUT straight to object storage
// (with progress), then the server records it in Files → Trips → <trip> and,
// for tickets, attaches it to the trip. The files module's own upload; no
// second storage.
import { checkUpload } from "@/modules/files/lib/validation"
import type { AttachedFile } from "../schema"
import { confirmTripUpload, prepareTripUpload } from "../server-actions"

/** PUT straight to object storage with progress (fetch has no upload progress). */
function put(url: string, file: File, mime: string, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", url)
    xhr.setRequestHeader("Content-Type", mime)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage refused the upload (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."))
    xhr.send(file)
  })
}

/** Uploads one file into the trip's folder; throws an Error with a message people can read. */
export async function uploadToTrip(
  tripId: string,
  file: File,
  { attach = true, onProgress = () => {} }: { attach?: boolean; onProgress?: (loaded: number) => void } = {},
): Promise<AttachedFile> {
  const check = checkUpload(file)
  if (!check.ok) throw new Error(check.error)
  const prepared = await prepareTripUpload({
    tripId,
    name: file.name,
    size: file.size,
    type: file.type,
  })
  if (!prepared.ok) throw new Error(prepared.error)
  await put(prepared.value.url, file, prepared.value.mime, onProgress)
  const confirmed = await confirmTripUpload({
    tripId,
    key: prepared.value.key,
    name: file.name,
    folderId: prepared.value.folderId,
    attach,
  })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value
}
