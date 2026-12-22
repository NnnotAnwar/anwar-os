import "server-only"
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { Worker } from "tesseract.js"

// OCR on the server for text search inside files: tesseract.js (Tesseract's
// LSTM engine compiled to WebAssembly) in a Node worker thread, with the
// Czech, English and Russian "best_int" models. Everything stays on this
// server: the language data is the copy scripts/ocr-assets.mjs puts in
// public/ocr/<version>/lang for the browser tools (the image ships it), so
// nothing is downloaded at runtime, and no file leaves the machine.
//
// One engine per process, created on first use and terminated when the
// indexer runs out of work (it holds ~150 MB while loaded). A read that
// overruns its time is cut off by terminating the worker thread.

/** tesseract.js's version: public/ocr/<version>/ (a test keeps it in step with the package). */
export const OCR_ASSETS_VERSION = "7.0.0"
export const OCR_LANGS = ["ces", "eng", "rus"] as const

export class OcrTimeoutError extends Error {
  constructor() {
    super("Timed out while reading the file.")
  }
}

/** Where the language data is: public/ocr/<version>/lang under the server's working directory. */
export function ocrLangPath(cwd = process.cwd()): string {
  const dir = join(cwd, "public", "ocr", OCR_ASSETS_VERSION, "lang")
  if (!OCR_LANGS.every((lang) => existsSync(join(dir, `${lang}.traineddata.gz`)))) {
    throw new Error(`OCR language data is missing in ${dir}: run \`node scripts/ocr-assets.mjs\` (pnpm dev and pnpm build do).`)
  }
  return dir
}

export type OcrEngine = {
  /** The text in an image (PNG, JPEG, WebP, GIF or PGM bytes). Rejects with OcrTimeoutError when `signal` aborts. */
  read(image: Uint8Array, signal: AbortSignal): Promise<string>
  /** Frees the worker thread; the next read starts a new one. */
  close(): Promise<void>
}

export function createOcrEngine(langPath: () => string = () => ocrLangPath()): OcrEngine {
  let worker: Promise<Worker> | null = null

  const start = () => {
    worker ??= import("tesseract.js").then(({ createWorker, OEM }) =>
      createWorker([...OCR_LANGS], OEM.LSTM_ONLY, {
        langPath: langPath(),
        gzip: true,
        // Never write a cache next to the server (its files are read-only).
        cacheMethod: "none",
        logger: () => {},
        errorHandler: () => {},
      }),
    )
    worker.catch(() => {
      worker = null
    })
    return worker
  }

  const close = async () => {
    const current = worker
    worker = null
    if (current) await current.then((w) => w.terminate()).catch(() => {})
  }

  return {
    async read(image, signal) {
      if (signal.aborted) throw new OcrTimeoutError()
      const w = await start()
      let onAbort: (() => void) | null = null
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => {
          // The only way to stop a read in progress: end the thread.
          void close()
          reject(new OcrTimeoutError())
        }
        signal.addEventListener("abort", onAbort, { once: true })
      })
      try {
        // tesseract.js takes a Buffer (not any Uint8Array) in Node; this one shares the memory.
        const { data } = await Promise.race([w.recognize(Buffer.from(image.buffer, image.byteOffset, image.byteLength)), aborted])
        return data.text
      } finally {
        if (onAbort) signal.removeEventListener("abort", onAbort)
      }
    },
    close,
  }
}
