// Text extraction for search inside files, end to end on small fixtures: a
// PDF with a text layer, a scanned PDF (an image, no text) and a photo, read
// with the real pdf.js and Tesseract (WebAssembly, no system packages). The
// language data comes from public/ocr, which scripts/ocr-assets.mjs fills.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import fontkit from "@pdf-lib/fontkit"
import { PDFDocument } from "pdf-lib"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { INTER_REGULAR } from "@/modules/review/fonts/inter"

vi.mock("server-only", () => ({}))

const { extractText, SkipFileError } = await import("./extract")
const { createOcrEngine, OcrTimeoutError, OCR_ASSETS_VERSION } = await import("./ocr")

const scan = new Uint8Array(readFileSync(join(import.meta.dirname, "__fixtures__", "lease-scan.png")))
const ocr = createOcrEngine()
const signal = () => AbortSignal.timeout(60_000)

beforeAll(() => {
  execFileSync(process.execPath, ["scripts/ocr-assets.mjs"], { stdio: "ignore" })
})

afterAll(() => ocr.close())

async function textPdf() {
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  const font = await doc.embedFont(Buffer.from(INTER_REGULAR, "base64"), { subset: true })
  doc.addPage([400, 200]).drawText("Nájemní smlouva, IBAN CZ65 0800", { x: 20, y: 150, size: 14, font })
  doc.addPage([400, 200]).drawText("Договор аренды · žluťoučký kůň", { x: 20, y: 150, size: 14, font })
  return doc.save()
}

async function scannedPdf(pages = 1) {
  const doc = await PDFDocument.create()
  const png = await doc.embedPng(scan)
  for (let i = 0; i < pages; i++) doc.addPage([640, 150]).drawImage(png, { x: 0, y: 0, width: 640, height: 150 })
  return doc.save()
}

describe("extractText", () => {
  it("reads a PDF's own text, page by page", async () => {
    const out = await extractText(await textPdf(), "application/pdf", { ocr, signal: signal() })
    expect(out.method).toBe("pdf")
    expect(out.pages).toBe(2)
    expect(out.text).toContain("Nájemní smlouva, IBAN CZ65 0800")
    expect(out.text).toContain("Договор аренды")
    expect(out.note).toBe("")
  })

  it("reads a scanned PDF with OCR", { timeout: 60_000 }, async () => {
    const out = await extractText(await scannedPdf(), "application/pdf", { ocr, signal: signal() })
    expect(out.method).toBe("ocr")
    expect(out.pages).toBe(1)
    expect(out.text).toContain("Nájemní smlouva")
    expect(out.text).toContain("IBAN CZ65 0800 0000 1920 0014 5399")
    expect(out.text).toContain("Договор аренды квартиры")
  })

  it("reads a photo with OCR", { timeout: 60_000 }, async () => {
    const out = await extractText(scan, "image/png", { ocr, signal: signal() })
    expect(out).toMatchObject({ method: "ocr", pages: null })
    expect(out.text).toContain("Nájemní smlouva")
  })

  it("stops OCR at the page limit and says so", { timeout: 60_000 }, async () => {
    const limits = { pdfPages: 500, ocrPages: 1, maxPixels: 40_000_000, maxChars: 200_000 }
    const out = await extractText(await scannedPdf(3), "application/pdf", { ocr, signal: signal(), limits })
    expect(out.pages).toBe(3)
    expect(out.note).toBe("2 more scanned pages not read (OCR stops at 1)")
  })

  it("reads plain text files as they are", async () => {
    const out = await extractText(new TextEncoder().encode("Účet\u0000 za\r\nelektřinu"), "text/plain", { ocr, signal: signal() })
    expect(out).toEqual({ method: "text", text: "Účet za\nelektřinu", pages: null, note: "" })
  })

  it("skips what it can't read, saying why", async () => {
    await expect(extractText(new TextEncoder().encode("not a pdf"), "application/pdf", { ocr, signal: signal() })).rejects.toThrow(
      new SkipFileError("Not a readable PDF"),
    )
    await expect(extractText(new Uint8Array([1, 2, 3]), "application/zip", { ocr, signal: signal() })).rejects.toBeInstanceOf(SkipFileError)
    // A PNG header claiming 10 000 × 10 000 pixels.
    const huge = scan.slice()
    new DataView(huge.buffer).setUint32(16, 10_000)
    new DataView(huge.buffer).setUint32(20, 10_000)
    await expect(extractText(huge, "image/png", { ocr, signal: signal() })).rejects.toThrow("Image too large to read (100 megapixels)")
  })

  it("gives up when its time runs out", async () => {
    await expect(extractText(scan, "image/png", { ocr, signal: AbortSignal.abort() })).rejects.toBeInstanceOf(OcrTimeoutError)
  })
})

describe("OCR assets", () => {
  it("match the installed tesseract.js (public/ocr/<version>)", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "node_modules/tesseract.js/package.json"), "utf8"))
    expect(OCR_ASSETS_VERSION).toBe(pkg.version)
  })
})
