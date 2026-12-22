// The Files upload queue: each file is checked locally, gets a presigned URL
// from the server, goes straight to storage, then the server confirms and
// records it. One queue for the whole tab, outside React, so the uploads and
// their tray outlive the folder page that started them (opening another folder
// mid-upload used to drop the tray while the files kept going). Client-safe;
// the server calls are passed in, so it's unit-tested (upload-queue.test.ts).
import type { UploadStatus } from "./upload-progress"
import { checkUpload } from "./validation"

export type Upload = {
  id: string
  name: string
  size: number
  loaded: number
  status: UploadStatus
  error?: string
  /** Where it's going: the folder and its name ("Files" for the top level). */
  folderId: string | null
  folderName: string
  /** A failed upload that can go again (not one refused before it started, e.g. too big). */
  retryable: boolean
}

type Failure = { ok: false; error: string }

export type UploadDeps = {
  prepare: (input: { name: string; size: number; type: string; folderId: string | null }) => Promise<{ ok: true; value: { url: string; key: string; mime: string } } | Failure>
  /** PUT the bytes; rejects once `signal` aborts. */
  put: (url: string, file: File, mime: string, onProgress: (loaded: number) => void, signal: AbortSignal) => Promise<void>
  confirm: (input: { key: string; name: string; folderId: string | null }) => Promise<{ ok: true } | Failure>
  /** Once a batch is over (nothing running or waiting): refresh the list, say how it went. */
  settled: (batch: { done: number; failed: number }) => void | Promise<void>
}

const CONCURRENCY = 3

export function createUploadQueue(deps: UploadDeps, concurrency = CONCURRENCY) {
  let uploads: Upload[] = []
  const listeners = new Set<() => void>()
  const files = new Map<string, File>()
  const running = new Map<string, AbortController>()
  const waiting: string[] = []
  let active = 0
  let done = 0
  let failed = 0

  const set = (next: Upload[]) => {
    uploads = next
    listeners.forEach((l) => l())
  }
  const patch = (id: string, next: Partial<Upload>) => set(uploads.map((u) => (u.id === id ? { ...u, ...next } : u)))
  const drop = (ids: Set<string>) => {
    ids.forEach((id) => files.delete(id))
    set(uploads.filter((u) => !ids.has(u.id)))
  }
  const finished = (u: Upload) => u.status === "done" || u.status === "error"

  async function work(id: string) {
    const file = files.get(id)
    const upload = uploads.find((u) => u.id === id)
    if (!file || !upload) return
    const controller = new AbortController()
    running.set(id, controller)
    const { folderId } = upload
    try {
      const prepared = await deps.prepare({ name: file.name, size: file.size, type: file.type, folderId })
      if (controller.signal.aborted) throw new Error("Canceled.")
      if (!prepared.ok) throw new Error(prepared.error)
      patch(id, { status: "uploading" })
      await deps.put(prepared.value.url, file, prepared.value.mime, (loaded) => patch(id, { loaded }), controller.signal)
      // Past here it's in storage: saving runs to the end, a cancel no longer applies.
      running.delete(id)
      patch(id, { status: "saving", loaded: file.size })
      const confirmed = await deps.confirm({ key: prepared.value.key, name: file.name, folderId })
      if (!confirmed.ok) throw new Error(confirmed.error)
      patch(id, { status: "done" })
      files.delete(id)
      done++
    } catch (error) {
      if (controller.signal.aborted && running.has(id)) {
        drop(new Set([id]))
      } else {
        patch(id, { status: "error", error: error instanceof Error ? error.message : "Upload failed.", retryable: true })
        failed++
      }
    } finally {
      running.delete(id)
    }
  }

  function pump() {
    while (active < concurrency && waiting.length) {
      const id = waiting.shift()!
      active++
      void work(id).then(async () => {
        active--
        if (active > 0 || waiting.length > 0) return pump()
        const batch = { done, failed }
        done = 0
        failed = 0
        await deps.settled(batch)
      })
    }
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => uploads,
    busy: () => uploads.some((u) => !finished(u)),

    /** Queues files for a folder. Rows already finished make way for them. */
    add(list: FileList | File[], folderId: string | null, folderName: string) {
      const next: Upload[] = []
      for (const file of Array.from(list)) {
        const id = crypto.randomUUID()
        const base = { id, name: file.name, size: file.size, loaded: 0, folderId, folderName }
        const check = checkUpload(file)
        if (!check.ok) {
          next.push({ ...base, status: "error", error: check.error, retryable: false })
          continue
        }
        files.set(id, file)
        next.push({ ...base, status: "queued", retryable: false })
        waiting.push(id)
      }
      uploads.filter(finished).forEach((u) => files.delete(u.id))
      set([...uploads.filter((u) => !finished(u)), ...next])
      pump()
    },

    /** Stops a file still waiting or on its way to storage; it leaves the tray. */
    cancel(id: string) {
      const controller = running.get(id)
      if (controller) return controller.abort()
      const at = waiting.indexOf(id)
      if (at < 0) return
      waiting.splice(at, 1)
      drop(new Set([id]))
    },

    /** Sends a failed file again. */
    retry(id: string) {
      const upload = uploads.find((u) => u.id === id)
      if (!upload || upload.status !== "error" || !upload.retryable || !files.has(id)) return
      patch(id, { status: "queued", loaded: 0, error: undefined, retryable: false })
      waiting.push(id)
      pump()
    },

    /** Closes the finished rows. */
    clear() {
      drop(new Set(uploads.filter(finished).map((u) => u.id)))
    },
  }
}

export type UploadQueue = ReturnType<typeof createUploadQueue>
