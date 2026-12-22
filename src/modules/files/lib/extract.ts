import "server-only"
import { join } from "node:path"
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs"
import { imageDimensions, rotateGrey, toGrey, toPgm, type DecodedImage } from "./image-bytes"
import { OcrTimeoutError, type OcrEngine } from "./ocr"
import { cleanText, NOT_READ_REASON, TEXT_LIMITS, textKind, type FileTextMethod } from "./text-search"

// Reads the text in one file, for search by content:
//   text files    decoded as UTF-8;
//   PDFs          pdf.js (already a dependency, run in Node) reads each page's
//                 own text; a page with next to no text but an image is a
//                 scan, and its largest image goes to OCR;
//   images        straight to OCR (./ocr.ts, Tesseract in WebAssembly).
// pdf.js runs without a worker or a canvas here: its image decoders hand over
// raw pixels, which become a greyscale PGM for Tesseract. Nothing here touches
// the database or storage (../text-index.ts does).

export type Extracted = {
  method: FileTextMethod
  text: string
  /** Pages in a PDF, null for other files. */
  pages: number | null
  /** What was left out, for people ("Read the first 20 pages with OCR"). Empty when nothing was. */
  note: string
}

/** The file can't be read; the message says why, for people ("Password-protected PDF"). */
export class SkipFileError extends Error {}

export type ExtractOptions = {
  ocr: OcrEngine
  signal: AbortSignal
  limits?: Record<"pdfPages" | "ocrPages" | "maxPixels" | "maxChars", number>
}

export async function extractText(bytes: Uint8Array, mime: string, { ocr, signal, limits = TEXT_LIMITS }: ExtractOptions): Promise<Extracted> {
  const kind = textKind(mime)
  if (kind === "text") {
    return { method: "text", text: cleanText(new TextDecoder("utf-8").decode(bytes), limits.maxChars), pages: null, note: "" }
  }
  if (kind === "image") {
    const size = imageDimensions(bytes)
    if (size && size.width * size.height > limits.maxPixels) {
      throw new SkipFileError(`Image too large to read (${Math.round((size.width * size.height) / 1e6)} megapixels)`)
    }
    const text = await ocr.read(bytes, signal)
    return { method: "ocr", text: cleanText(text, limits.maxChars), pages: null, note: "" }
  }
  if (kind === "pdf") return extractPdf(bytes, { ocr, signal, limits })
  throw new SkipFileError(NOT_READ_REASON)
}

type Pdfjs = typeof import("pdfjs-dist/legacy/build/pdf.mjs")
let pdfjsPromise: Promise<Pdfjs> | null = null

/** pdf.js with its worker code loaded in this thread (Node has no web workers to give it). */
function loadPdfjs(): Promise<Pdfjs> {
  pdfjsPromise ??= (async () => {
    const holder = globalThis as typeof globalThis & { pdfjsWorker?: unknown }
    holder.pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.mjs")
    return import("pdfjs-dist/legacy/build/pdf.mjs")
  })()
  pdfjsPromise.catch(() => {
    pdfjsPromise = null
  })
  return pdfjsPromise
}

/** pdf.js's own files on disk: decoders for JPEG 2000 and JBIG2 scans, and the CMaps some fonts need. */
const pdfjsDir = (file: string) => `${join(process.cwd(), "node_modules", "pdfjs-dist", file)}/`

/** Letters and digits on a page: below this it's treated as a scan. */
const SCAN_THRESHOLD = 20

async function extractPdf(bytes: Uint8Array, { ocr, signal, limits }: Required<ExtractOptions>): Promise<Extracted> {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({
    // pdf.js takes the buffer over; keep the caller's.
    data: new Uint8Array(bytes),
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: pdfjs.VerbosityLevel.ERRORS,
    wasmUrl: pdfjsDir("wasm"),
    cMapUrl: pdfjsDir("cmaps"),
    cMapPacked: true,
  })
  let pdf: PDFDocumentProxy
  try {
    pdf = await task.promise
  } catch (error) {
    await task.destroy().catch(() => {})
    if (error instanceof pdfjs.PasswordException) throw new SkipFileError("Password-protected PDF")
    if (error instanceof pdfjs.InvalidPDFException) throw new SkipFileError("Not a readable PDF")
    throw error
  }

  try {
    const total = pdf.numPages
    const readable = Math.min(total, limits.pdfPages)
    const parts: string[] = []
    let ocrPages = 0
    let scansLeft = 0
    let length = 0
    for (let n = 1; n <= readable && length < limits.maxChars; n++) {
      if (signal.aborted) throw new OcrTimeoutError()
      const page = await pdf.getPage(n)
      try {
        let text = pageText(await page.getTextContent())
        if (countLetters(text) < SCAN_THRESHOLD) {
          if (ocrPages < limits.ocrPages) {
            const image = await largestImage(pdfjs, page, limits.maxPixels)
            if (image) {
              ocrPages++
              text = `${text}\n${await ocr.read(image, signal)}`
            }
          } else if (await hasImage(pdfjs, page)) {
            scansLeft++
          }
        }
        parts.push(text)
        length += text.length
      } finally {
        page.cleanup()
      }
    }
    const note = [
      readable < total ? `Read the first ${readable} of ${total} pages` : null,
      scansLeft ? `${scansLeft} more scanned ${scansLeft === 1 ? "page" : "pages"} not read (OCR stops at ${limits.ocrPages})` : null,
    ]
      .filter(Boolean)
      .join(" · ")
    return { method: ocrPages ? "ocr" : "pdf", text: cleanText(parts.join("\n\n"), limits.maxChars), pages: total, note }
  } finally {
    await task.destroy().catch(() => {})
  }
}

type TextContent = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>

function pageText(content: TextContent): string {
  let out = ""
  for (const item of content.items) {
    if (!("str" in item)) continue
    out += item.str
    if (item.hasEOL) out += "\n"
  }
  return out
}

const countLetters = (text: string) => text.match(/[\p{L}\p{N}]/gu)?.length ?? 0

/** The ids of the images a page paints (inline images carry their data instead). */
async function pageImages(pdfjs: Pdfjs, page: PDFPageProxy) {
  const ops = await page.getOperatorList()
  const images: (string | DecodedImage)[] = []
  ops.fnArray.forEach((fn, i) => {
    const args = ops.argsArray[i] as unknown[]
    if (fn === pdfjs.OPS.paintImageXObject && typeof args[0] === "string") images.push(args[0])
    else if (fn === pdfjs.OPS.paintInlineImageXObject && args[0] && typeof args[0] === "object") images.push(args[0] as DecodedImage)
  })
  return images
}

async function hasImage(pdfjs: Pdfjs, page: PDFPageProxy) {
  return (await pageImages(pdfjs, page)).length > 0
}

function resolveImage(page: PDFPageProxy, id: string): Promise<DecodedImage | null> {
  const store = id.startsWith("g_") ? page.commonObjs : page.objs
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 10_000)
    store.get(
      id,
      (data: unknown) => {
        clearTimeout(timer)
        resolve(data && typeof data === "object" && "data" in data ? (data as DecodedImage) : null)
      },
      () => {
        clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

/** The page's biggest image as a PGM, upright (the page's /Rotate applied), or null. */
async function largestImage(pdfjs: Pdfjs, page: PDFPageProxy, maxPixels: number): Promise<Uint8Array | null> {
  let best: DecodedImage | null = null
  for (const ref of await pageImages(pdfjs, page)) {
    const image = typeof ref === "string" ? await resolveImage(page, ref) : ref
    if (!image?.data || !image.width || !image.height) continue
    if (image.width * image.height > maxPixels) continue
    if (!best || image.width * image.height > best.width * best.height) best = image
  }
  // Tiny images are logos and stamps, not a page of text.
  if (!best || best.width * best.height < 200 * 200) return null
  const grey = toGrey(best)
  if (!grey) return null
  const upright = rotateGrey(grey, best.width, best.height, page.rotate)
  return toPgm(upright.grey, upright.width, upright.height)
}
