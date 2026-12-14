"use client"

import { useEffect, useRef, useState } from "react"
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from "pdfjs-dist/legacy/build/pdf.mjs"
import { FilePdf } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { Rotation } from "../lib/pdf"

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs")

/** Longest side of a thumbnail in CSS pixels; rendered at up to 2× for sharp phones. */
const THUMB_SIZE = 180
/** pdf.js renders on the main thread here; two at a time keeps scrolling smooth. */
const CONCURRENCY = 2

let pdfjsPromise: Promise<Pdfjs> | null = null

/**
 * pdf.js, loaded on first use and only in the browser. The legacy build, because
 * the modern one leans on very new JavaScript (Map.getOrInsert, Math.sumPrecise)
 * that older iOS Safari lacks. The worker is a separate static file: the
 * `new URL(…, import.meta.url)` makes the bundler emit it under /_next/static,
 * same origin, which the page's CSP (worker-src 'self') allows.
 */
function loadPdfjs(): Promise<Pdfjs> {
  pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs").then(
    (pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).href
      return pdfjs
    },
    (error: unknown) => {
      pdfjsPromise = null
      throw error
    },
  )
  return pdfjsPromise
}

/**
 * Renders page thumbnails with pdf.js and keeps them as small JPEG object URLs
 * (a few KB each, rather than a canvas per page). Owns every URL it makes and
 * revokes them when a file is dropped or the tool unmounts.
 */
export class ThumbnailRenderer {
  private sources = new Map<string, Uint8Array>()
  /** pdf.js documents by file id. Destroying the loading task closes the document and frees its worker-side memory. */
  private docs = new Map<string, Promise<PDFDocumentLoadingTask>>()
  private pending = new Map<string, Promise<string>>()
  private urls = new Map<string, string>()
  private queue: Array<() => void> = []
  private active = 0
  /** Bumped by release(), so renders that finish afterwards throw their result away. */
  private generation = 0

  register(fileId: string, bytes: Uint8Array) {
    this.sources.set(fileId, bytes)
  }

  /** Forgets a file: revokes its thumbnails and closes its pdf.js document. */
  drop(fileId: string) {
    this.sources.delete(fileId)
    const prefix = `${fileId}:`
    for (const [key, url] of this.urls) {
      if (key.startsWith(prefix)) {
        URL.revokeObjectURL(url)
        this.urls.delete(key)
      }
    }
    for (const key of this.pending.keys()) if (key.startsWith(prefix)) this.pending.delete(key)
    const doc = this.docs.get(fileId)
    this.docs.delete(fileId)
    doc?.then((task) => task.destroy()).catch(() => {})
  }

  /** Frees everything derived (URLs, pdf.js documents) but keeps the registered files, so it can start over. */
  release() {
    this.generation++
    for (const url of this.urls.values()) URL.revokeObjectURL(url)
    this.urls.clear()
    this.pending.clear()
    for (const doc of this.docs.values()) doc.then((task) => task.destroy()).catch(() => {})
    this.docs.clear()
  }

  /** An object URL for a page's thumbnail (0-based index), rendered once and cached. */
  thumbnail(fileId: string, index: number): Promise<string> {
    const key = `${fileId}:${index}`
    const done = this.urls.get(key)
    if (done) return Promise.resolve(done)
    let job = this.pending.get(key)
    if (!job) {
      job = this.schedule(() => this.render(fileId, index, key))
      this.pending.set(key, job)
      job.catch(() => this.pending.delete(key))
    }
    return job
  }

  private schedule<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const run = () => {
        this.active++
        task()
          .then(resolve, reject)
          .finally(() => {
            this.active--
            this.queue.shift()?.()
          })
      }
      if (this.active < CONCURRENCY) run()
      else this.queue.push(run)
    })
  }

  private document(fileId: string): Promise<PDFDocumentProxy> {
    let task = this.docs.get(fileId)
    if (!task) {
      const bytes = this.sources.get(fileId)
      if (!bytes) return Promise.reject(new Error("File was removed"))
      // pdf.js takes ownership of (detaches) the buffer it's given; pdf-lib still reads the original.
      task = loadPdfjs().then((pdfjs) => pdfjs.getDocument({ data: bytes.slice(), useWasm: false }))
      this.docs.set(fileId, task)
    }
    const doc = task.then((t) => t.promise)
    doc.catch(() => {
      if (this.docs.get(fileId) === task) this.docs.delete(fileId)
    })
    return doc
  }

  private async render(fileId: string, index: number, key: string): Promise<string> {
    const generation = this.generation
    const doc = await this.document(fileId)
    const page = await doc.getPage(index + 1)
    try {
      const base = page.getViewport({ scale: 1 })
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1)
      const scale = (THUMB_SIZE * pixelRatio) / Math.max(base.width, base.height)
      const viewport = page.getViewport({ scale })
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(viewport.width))
      canvas.height = Math.max(1, Math.round(viewport.height))
      await page.render({ canvas, viewport }).promise
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82))
      canvas.width = canvas.height = 0
      if (!blob) throw new Error("Couldn't encode the thumbnail")
      const url = URL.createObjectURL(blob)
      if (generation !== this.generation || !this.sources.has(fileId)) {
        URL.revokeObjectURL(url)
        throw new Error("File was removed")
      }
      this.urls.set(key, url)
      this.pending.delete(key)
      return url
    } finally {
      page.cleanup()
    }
  }
}

/**
 * A page preview in a square box, rendered when it scrolls near the viewport.
 * The image fills the square with object-contain, so turning the square by
 * 90° keeps a rotated page inside the box.
 */
export function PdfThumbnail({
  renderer,
  fileId,
  index,
  rotation,
  className,
}: {
  renderer: ThumbnailRenderer
  fileId: string
  index: number
  rotation: Rotation
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<{ url?: string; failed?: boolean }>({})

  useEffect(() => {
    const element = ref.current
    if (!element) return
    let cancelled = false
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        observer.disconnect()
        renderer.thumbnail(fileId, index).then(
          (url) => !cancelled && setState({ url }),
          () => !cancelled && setState({ failed: true }),
        )
      },
      { rootMargin: "400px 0px" },
    )
    observer.observe(element)
    return () => {
      cancelled = true
      observer.disconnect()
    }
  }, [renderer, fileId, index])

  return (
    <div ref={ref} className={cn("relative aspect-square overflow-hidden rounded-md bg-muted", className)}>
      {state.url ? (
        // A blob: URL made on this device; next/image has nothing to optimise here.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={state.url}
          alt=""
          draggable={false}
          className="size-full object-contain transition-transform duration-200 motion-reduce:transition-none"
          style={rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
        />
      ) : (
        <div className="flex size-full items-center justify-center text-muted-foreground" aria-hidden>
          <FilePdf
            className={cn("size-6 transition-transform", !state.failed && "animate-pulse")}
            style={rotation ? { transform: `rotate(${rotation}deg)` } : undefined}
          />
        </div>
      )}
    </div>
  )
}
