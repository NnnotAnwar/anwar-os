"use client"

import { useLayoutEffect, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react"
import { useSearchParams } from "next/navigation"
import { toast } from "sonner"
import { Check, CloudUpload, RotateCcw, TriangleAlertIcon, X } from "@/components/icons"
import { Fill } from "@/components/motion"
import { Collapse, Presence } from "@/components/motion/presence"
import { overallPercent, uploadPercent } from "../lib/upload-progress"
import { createUploadQueue, type Upload, type UploadQueue } from "../lib/upload-queue"
import { formatBytes } from "../lib/validation"
import { confirmUpload, finishUploads, prepareUpload } from "../server-actions"

/** PUT straight to object storage with progress events (fetch has none for uploads). */
function putWithProgress(url: string, file: File, mime: string, onProgress: (loaded: number) => void, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", url)
    xhr.setRequestHeader("Content-Type", mime)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage refused the upload (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."))
    xhr.onabort = () => reject(new Error("Canceled."))
    signal.addEventListener("abort", () => xhr.abort(), { once: true })
    xhr.send(file)
  })
}

let queue: UploadQueue | null = null

/**
 * The tab's one upload queue (lib/upload-queue.ts). It lives outside the
 * folder page, so a file keeps its place in the tray when you open another
 * folder, and the tray stays until everything is through.
 */
export function uploads(): UploadQueue {
  if (queue) return queue
  const q = createUploadQueue({
    prepare: prepareUpload,
    put: putWithProgress,
    confirm: confirmUpload,
    async settled({ done, failed }) {
      if (done) {
        await finishUploads()
        toast.success(done === 1 ? "File uploaded" : `${done} files uploaded`)
      }
      if (failed && !done) toast.error(failed === 1 ? "The upload failed" : `${failed} uploads failed`)
    },
  })
  // Leaving mid-upload (a reload, closing the tab) loses the rest: warn first.
  const warn = (e: BeforeUnloadEvent) => e.preventDefault()
  let warning = false
  q.subscribe(() => {
    if (q.busy() === warning) return
    warning = q.busy()
    if (warning) window.addEventListener("beforeunload", warn)
    else window.removeEventListener("beforeunload", warn)
  })
  queue = q
  return q
}

const NONE: Upload[] = []
const noop = () => () => {}

function useUploads(): Upload[] {
  return useSyncExternalStore(
    typeof window === "undefined" ? noop : (l) => uploads().subscribe(l),
    () => uploads().snapshot(),
    () => NONE,
  )
}

/** Drop files anywhere on the list; an outline shows where they'll land. */
export function DropZone({
  onFiles,
  folderName,
  children,
}: {
  onFiles: (files: FileList) => void
  folderName: string
  children: ReactNode
}) {
  const [over, setOver] = useState(false)
  const depth = useRef(0)
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files")

  return (
    <div
      className="relative"
      onDragEnter={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current++
        setOver(true)
      }}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = "copy"
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return
        depth.current = Math.max(0, depth.current - 1)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        depth.current = 0
        setOver(false)
        if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files)
      }}
    >
      {children}
      <Presence
        open={over}
        className="motion-backdrop pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-xl border-2 border-dashed border-accent-500 bg-secondary/80 backdrop-blur-sm"
      >
        <p className="flex items-center gap-2 text-body-strong text-text-accent">
          <CloudUpload className="size-5" />
          Drop to upload to {folderName}
        </p>
      </Presence>
    </div>
  )
}

/**
 * The upload tray: floats above the page (and the tab bar on phones) so
 * progress stays in view while you scroll; collapses to one line. It shows
 * every upload of the tab, whichever folder is open, and says where each file
 * goes when that isn't the folder on screen. Toasts rise above it while it's
 * open (--upload-tray-height, globals.css), so they never cover it on a phone.
 */
export function UploadPanel() {
  const folderId = useSearchParams().get("folder")
  const list = useUploads()
  const [collapsed, setCollapsed] = useState(false)
  const tray = useRef<HTMLDivElement>(null)
  const open = list.length > 0

  useLayoutEffect(() => {
    const el = tray.current
    const panel = el?.parentElement
    if (!open || !el || !panel) return
    const root = document.documentElement
    const observer = new ResizeObserver(() => {
      root.style.setProperty("--upload-tray-height", `${panel.offsetHeight}px`)
      root.toggleAttribute("data-upload-tray", panel.offsetHeight > 0)
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      root.removeAttribute("data-upload-tray")
      root.style.removeProperty("--upload-tray-height")
    }
  }, [open])

  const q = uploads()
  const finished = list.every((u) => u.status === "done" || u.status === "error")
  const done = list.filter((u) => u.status === "done").length
  const failed = list.filter((u) => u.status === "error").length
  // Failed files (too big, refused) never arrive: leave them out of the count.
  const going = list.filter((u) => u.status !== "error")
  const overall = overallPercent(list)
  const elsewhere = list.some((u) => u.folderId !== folderId)
  return (
    <Presence
      open={open}
      role="region"
      aria-label="Uploads"
      className="motion-rise glass glass-menu fixed right-3 bottom-(--upload-tray-bottom) z-40 grid w-[min(22rem,calc(100vw-1.5rem))] rounded-xl p-3 shadow-(--shadow-glass-lg) md:right-6"
    >
      <div ref={tray}>
        <header className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-expanded={!collapsed}
            className="text-body-strong flex min-w-0 items-center gap-2 rounded text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <CloudUpload className="size-4 shrink-0 text-text-accent" />
            <span className="truncate tabular-nums">
              {finished
                ? failed
                  ? `${done} uploaded, ${failed} failed`
                  : `${done} ${done === 1 ? "file" : "files"} uploaded`
                : `Uploading ${Math.min(done + 1, going.length)} of ${going.length} · ${overall}%`}
            </span>
          </button>
          {finished && (
            <button type="button" onClick={() => q.clear()} className="text-caption relative touch-target rounded px-1 text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
              Close
            </button>
          )}
        </header>
        <Collapse open={!collapsed} className="pt-2">
          <ul className="motion-list grid max-h-56 grid-cols-1 gap-2 overflow-y-auto" aria-live="polite">
            {list.map((u) => {
              const pct = uploadPercent(u)
              const canCancel = u.status === "queued" || u.status === "uploading"
              const canRetry = u.status === "error" && u.retryable
              return (
                <li key={u.id} className="grid min-w-0 grid-cols-1 gap-1">
                  <div className="flex items-center gap-2">
                    {u.status === "done" ? (
                      <Check className="size-3.5 shrink-0 text-text-accent" aria-label="Uploaded" />
                    ) : u.status === "error" ? (
                      <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" aria-label="Failed" />
                    ) : (
                      <span className="size-3.5 shrink-0" />
                    )}
                    <span className="grid min-w-0 flex-1">
                      <span className="text-meta truncate">{u.name}</span>
                      {elsewhere && <span className="text-caption truncate text-muted-foreground">to {u.folderName}</span>}
                    </span>
                    <span className="text-caption shrink-0 text-muted-foreground tabular-nums">
                      {u.status === "error"
                        ? "Failed"
                        : u.status === "saving"
                          ? "Saving…"
                          : u.status === "done"
                            ? formatBytes(u.size)
                            : u.status === "queued"
                              ? "Waiting"
                              : `${pct}%`}
                    </span>
                    {(canCancel || canRetry) && (
                      <button
                        type="button"
                        onClick={() => (canRetry ? q.retry(u.id) : q.cancel(u.id))}
                        aria-label={canRetry ? `Retry ${u.name}` : `Cancel ${u.name}`}
                        title={canRetry ? "Retry" : "Cancel"}
                        className="relative grid size-6 shrink-0 touch-target max-md:size-8 place-items-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        {canRetry ? <RotateCcw className="size-3.5" /> : <X className="size-3.5" />}
                      </button>
                    )}
                  </div>
                  {u.status === "error" ? (
                    <p className="text-caption pl-5.5 wrap-anywhere text-destructive">{u.error}</p>
                  ) : (
                    u.status !== "done" && (
                      <div
                        className="ml-5.5 h-1 overflow-hidden rounded-full bg-muted"
                        role="progressbar"
                        aria-label={`Uploading ${u.name}`}
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                      >
                        <Fill percent={pct} />
                      </div>
                    )
                  )}
                </li>
              )
            })}
          </ul>
        </Collapse>
      </div>
    </Presence>
  )
}
