// Progress numbers for upload rows and the tray's total. Client-safe and pure.

export type UploadStatus = "queued" | "uploading" | "saving" | "done" | "error"

/**
 * Bytes sent as a percentage. An empty file has no bytes to send, so it reads
 * 0 % until it's through, never a full bar while it's still waiting.
 */
export function filePercent(loaded: number, size: number): number {
  if (size <= 0) return 0
  return Math.min(100, Math.round((loaded / size) * 100))
}

/** One row of the Files tray: empty while waiting, full once the bytes are in. */
export function uploadPercent(u: { status: UploadStatus; loaded: number; size: number }): number {
  if (u.status === "saving" || u.status === "done") return 100
  if (u.status !== "uploading") return 0
  return filePercent(u.loaded, u.size)
}

/**
 * The tray's total, by bytes. Failed files never arrive, so they're left out;
 * when every file is empty, by files instead.
 */
export function overallPercent(uploads: { status: UploadStatus; loaded: number; size: number }[]): number {
  const going = uploads.filter((u) => u.status !== "error")
  if (!going.length) return 100
  const total = going.reduce((a, u) => a + u.size, 0)
  if (!total) return Math.round((going.filter((u) => u.status === "saving" || u.status === "done").length / going.length) * 100)
  const loaded = going.reduce((a, u) => a + (uploadPercent(u) === 100 ? u.size : u.status === "uploading" ? Math.min(u.loaded, u.size) : 0), 0)
  return Math.round((loaded / total) * 100)
}
