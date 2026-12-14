/**
 * The PDF work behind the PDF tools, with pdf-lib: open a file, then copy its
 * pages (in any order, rotated) into new documents. Runs in the browser; the
 * page imports this module on demand so pdf-lib isn't in the first load.
 */
import { degrees, EncryptedPDFError, PDFDocument } from "pdf-lib"
import { normalizeRotation, type Rotation } from "./pdf"

export type OpenResult =
  | { ok: true; doc: PDFDocument; pageCount: number }
  | { ok: false; reason: "encrypted" | "empty" | "invalid"; message: string }

/**
 * Opens a PDF for copying pages out of it. Encrypted files are refused: pdf-lib
 * can't decrypt, and with `ignoreEncryption` it would copy still-encrypted
 * content streams, which come out as blank or garbled pages. That includes PDFs
 * that open without a password but carry an owner password (print or edit
 * restrictions).
 */
export async function openPdf(bytes: Uint8Array): Promise<OpenResult> {
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false })
  } catch (error) {
    if (error instanceof EncryptedPDFError || (error instanceof Error && /encrypt/i.test(error.message))) {
      return {
        ok: false,
        reason: "encrypted",
        message:
          "It's encrypted or password-protected, and this tool can't decrypt PDFs. Open it in a PDF viewer, then print or export it to a new PDF and add that.",
      }
    }
    return {
      ok: false,
      reason: "invalid",
      message: "It doesn't look like a valid PDF, or it's damaged.",
    }
  }
  const pageCount = doc.getPageCount()
  if (pageCount === 0) return { ok: false, reason: "empty", message: "It has no pages." }
  return { ok: true, doc, pageCount }
}

/** One page to put in an output file: from which document, which page (0-based), with how much extra rotation. */
export type PageSource = { doc: PDFDocument; index: number; rotation: Rotation }

/**
 * Builds a new PDF from pages of open documents, in the given order. A page's
 * own /Rotate is kept and the extra rotation added on top. The same page may
 * appear more than once.
 */
export async function buildPdf(pages: readonly PageSource[]): Promise<Uint8Array> {
  const out = await PDFDocument.create()
  // Copy from each source in one call (shared fonts and images are copied once), then add in order.
  const bySource = new Map<PDFDocument, number[]>()
  pages.forEach((p, i) => {
    const list = bySource.get(p.doc) ?? []
    list.push(i)
    bySource.set(p.doc, list)
  })
  const copied = new Array<Awaited<ReturnType<PDFDocument["copyPages"]>>[number]>(pages.length)
  for (const [doc, positions] of bySource) {
    const result = await out.copyPages(
      doc,
      positions.map((i) => pages[i].index),
    )
    positions.forEach((position, k) => {
      copied[position] = result[k]
    })
  }
  pages.forEach((p, i) => {
    const page = copied[i]
    if (p.rotation) page.setRotation(degrees(normalizeRotation(page.getRotation().angle + p.rotation)))
    out.addPage(page)
  })
  return out.save()
}
