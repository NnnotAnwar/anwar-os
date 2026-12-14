// Page side of the Text from photo tool: one tesseract.js worker, its core and
// language data served from this site (scripts/ocr-assets.mjs, the same files
// as the document scanner's), so photos and text never leave the browser.
// Browser-only; tesseract.js is loaded on the first photo.
import type { Worker } from "tesseract.js"
import { OCR_VERSION } from "@/modules/documents/lib/scan/ocr"
import type { OcrLine } from "../lib/ocr"

const BASE = `/ocr/${OCR_VERSION}`

/** "loading": the engine or a language (first time ~2–3 MB each); "reading": recognising, 0–1. */
export type OcrProgress = { stage: "loading" | "reading"; progress: number }

export type OcrResult = { text: string; confidence: number; lines: OcrLine[] }

export class OcrCancelled extends Error {
  constructor() {
    super("Cancelled")
    this.name = "OcrCancelled"
  }
}

let listener: ((p: OcrProgress) => void) | null = null
let current: { langs: string; worker: Promise<Worker> } | null = null

function report(m: { status: string; progress?: number }) {
  listener?.({ stage: m.status === "recognizing text" ? "reading" : "loading", progress: m.progress ?? 0 })
}

async function getWorker(langs: string): Promise<Worker> {
  if (current) {
    const existing = current
    const worker = await existing.worker
    if (existing.langs === langs) return worker
    // Other languages: swap the models in the same worker (only the chosen ones load).
    existing.langs = langs
    try {
      await worker.reinitialize(langs)
    } catch (error) {
      if (current === existing) current = null
      await worker.terminate().catch(() => {})
      throw error
    }
    return worker
  }
  const entry = {
    langs,
    worker: import("tesseract.js").then(({ createWorker, OEM }) =>
      createWorker(langs, OEM.LSTM_ONLY, {
        workerPath: `${BASE}/worker.min.js`,
        corePath: `${BASE}/core`,
        langPath: `${BASE}/lang`,
        gzip: true,
        // The site's CSP allows workers from this origin only, not blob: URLs.
        workerBlobURL: false,
        logger: report,
      }),
    ),
  }
  current = entry
  entry.worker.catch(() => {
    if (current === entry) current = null
  })
  return entry.worker
}

/** Stops the worker (and whatever it is doing) and frees its memory; the next photo starts a fresh one. */
export async function releaseOcr() {
  const entry = current
  current = null
  if (entry) await (await entry.worker.catch(() => null))?.terminate().catch(() => {})
}

type Words = { text: string; confidence: number }[]

/**
 * Recognises the text on a canvas with the given languages ("eng+ces").
 * Aborting terminates the worker (tesseract.js can't stop a job otherwise)
 * and rejects with OcrCancelled.
 */
export async function recognise(
  canvas: HTMLCanvasElement,
  langs: string,
  { onProgress, signal }: { onProgress?: (p: OcrProgress) => void; signal?: AbortSignal } = {},
): Promise<OcrResult> {
  if (signal?.aborted) throw new OcrCancelled()
  listener = onProgress ?? null
  let onAbort: (() => void) | undefined
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => {
      void releaseOcr()
      reject(new OcrCancelled())
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
  try {
    const job = (async () => {
      const worker = await getWorker(langs)
      const { data } = await worker.recognize(canvas, {}, { text: true, blocks: true })
      const lines: OcrLine[] = []
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) lines.push((line.words as Words).map((w) => ({ text: w.text, confidence: w.confidence })))
          lines.push([]) // a paragraph break
        }
      }
      while (lines.length > 0 && lines[lines.length - 1]!.length === 0) lines.pop()
      return { text: data.text, confidence: data.confidence, lines }
    })()
    return await Promise.race([job, aborted])
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort)
    listener = null
  }
}
