import { PDFDocument, degrees } from "pdf-lib"
import { describe, expect, it } from "vitest"
import {
  describePositions,
  everyPage,
  fileStem,
  formatBytes,
  looksLikePdf,
  mergedFileName,
  moveItem,
  movePage,
  normalizeRotation,
  pagesFileName,
  pagesForFile,
  parsePageRanges,
  rangePositions,
  removePages,
  rotatePages,
  safeFileName,
  selectedPositions,
  uniqueNames,
  type PageItem,
} from "./pdf"
import { buildPdf, openPdf } from "./pdf-build"

describe("parsePageRanges", () => {
  it("reads pages, closed and open ranges", () => {
    expect(parsePageRanges("1-3, 5, 8-", 10)).toEqual({
      ok: true,
      ranges: [
        { start: 1, end: 3 },
        { start: 5, end: 5 },
        { start: 8, end: 10 },
      ],
    })
    expect(parsePageRanges("-2", 4)).toEqual({ ok: true, ranges: [{ start: 1, end: 2 }] })
  })

  it("accepts dashes, spaces, semicolons and new lines", () => {
    expect(parsePageRanges(" 2 – 4 ;6\n7 - 7 ", 9)).toEqual({
      ok: true,
      ranges: [
        { start: 2, end: 4 },
        { start: 6, end: 6 },
        { start: 7, end: 7 },
      ],
    })
  })

  it("ignores empty parts", () => {
    expect(parsePageRanges("1,,2,", 3)).toEqual({
      ok: true,
      ranges: [
        { start: 1, end: 1 },
        { start: 2, end: 2 },
      ],
    })
  })

  it("explains what's wrong", () => {
    const error = (input: string, count = 5) => {
      const result = parsePageRanges(input, count)
      return result.ok ? null : result.error
    }
    expect(error("")).toMatch(/Enter pages/)
    expect(error("abc")).toMatch(/isn't a page/)
    expect(error("1 3")).toMatch(/isn't a page/)
    expect(error("-")).toMatch(/isn't a page/)
    expect(error("1-2-3")).toMatch(/isn't a page/)
    expect(error("0")).toMatch(/no page 0/)
    expect(error("4-9")).toMatch(/no page 9: the document has 5 pages/)
    expect(error("2", 1)).toMatch(/has 1 page\./)
    expect(error("5-3")).toMatch(/backwards. Write it as 3-5/)
    expect(error("1", 0)).toMatch(/no pages/)
  })
})

describe("page list", () => {
  const pages: PageItem[] = [...pagesForFile("a", 3), ...pagesForFile("b", 2)]

  it("lists a file's pages in order", () => {
    expect(pagesForFile("f", 2)).toEqual([
      { id: "f:0", fileId: "f", index: 0, rotation: 0 },
      { id: "f:1", fileId: "f", index: 1, rotation: 0 },
    ])
  })

  it("moves items and pages, clamped at the ends", () => {
    expect(moveItem([1, 2, 3, 4], 0, 2)).toEqual([2, 3, 1, 4])
    expect(moveItem([1, 2, 3, 4], 3, 0)).toEqual([4, 1, 2, 3])
    expect(moveItem([1, 2], 0, 5)).toEqual([1, 2])
    expect(movePage(pages, "a:1", -1).map((p) => p.id)).toEqual(["a:1", "a:0", "a:2", "b:0", "b:1"])
    expect(movePage(pages, "a:0", -1).map((p) => p.id)).toEqual(pages.map((p) => p.id))
    expect(movePage(pages, "b:1", 1).map((p) => p.id)).toEqual(pages.map((p) => p.id))
    expect(movePage(pages, "a:2", 1).map((p) => p.id)).toEqual(["a:0", "a:1", "b:0", "a:2", "b:1"])
  })

  it("rotates clockwise and wraps around", () => {
    let list = rotatePages(pages, new Set(["a:0", "b:1"]))
    expect(list.map((p) => p.rotation)).toEqual([90, 0, 0, 0, 90])
    for (let i = 0; i < 3; i++) list = rotatePages(list, new Set(["a:0"]))
    expect(list[0].rotation).toBe(0)
    expect(rotatePages(pages, new Set(["a:1"]), -90)[1].rotation).toBe(270)
    expect(normalizeRotation(-90)).toBe(270)
    expect(normalizeRotation(450)).toBe(90)
    expect(normalizeRotation(44)).toBe(0)
    expect(normalizeRotation(Number.NaN)).toBe(0)
  })

  it("removes pages and reports selected positions in list order", () => {
    expect(removePages(pages, new Set(["a:1", "b:0"])).map((p) => p.id)).toEqual(["a:0", "a:2", "b:1"])
    const moved = movePage(pages, "b:1", -4)
    expect(selectedPositions(moved, new Set(["b:1", "a:2"]))).toEqual([1, 4])
  })
})

describe("names and labels", () => {
  it("describes positions as ranges", () => {
    expect(describePositions([9, 1, 2, 3, 5, 8, 2])).toBe("1-3, 5, 8-9")
    expect(describePositions([])).toBe("")
  })

  it("names output files", () => {
    expect(fileStem("Report.final.PDF")).toBe("Report.final")
    expect(fileStem(".pdf")).toBe("document")
    expect(pagesFileName("report", [1, 2, 3])).toBe("report (pages 1-3).pdf")
    expect(pagesFileName("report", [5])).toBe("report (page 5).pdf")
    expect(pagesFileName("report", [2, 4])).toBe("report (pages 2, 4).pdf")
    const scattered = Array.from({ length: 20 }, (_, i) => i * 2 + 1)
    expect(pagesFileName("report", scattered)).toBe("report (20 pages).pdf")
    expect(safeFileName('a/b:c*?"<>|d')).toBe("a b c d")
    expect(uniqueNames(["x.pdf", "y.pdf", "X.pdf", "x.pdf"])).toEqual(["x.pdf", "y.pdf", "X (2).pdf", "x (3).pdf"])
  })

  it("names the merged file after its source", () => {
    const names = new Map([
      ["a", "Contract.pdf"],
      ["b", "Annex.pdf"],
    ])
    expect(mergedFileName(pagesForFile("a", 2), names)).toBe("Contract (edited).pdf")
    expect(mergedFileName([...pagesForFile("a", 1), ...pagesForFile("b", 1)], names)).toBe("merged.pdf")
  })

  it("splits every page and expands ranges", () => {
    expect(everyPage(3)).toEqual([
      { start: 1, end: 1 },
      { start: 2, end: 2 },
      { start: 3, end: 3 },
    ])
    expect(rangePositions({ start: 4, end: 6 })).toEqual([4, 5, 6])
  })

  it("formats sizes", () => {
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(1536)).toBe("1.5 KB")
    expect(formatBytes(1024 * 1024)).toBe("1 MB")
    expect(formatBytes(150 * 1024 * 1024)).toBe("150 MB")
  })

  it("spots a PDF header", () => {
    expect(looksLikePdf(new TextEncoder().encode("%PDF-1.7\n..."))).toBe(true)
    expect(looksLikePdf(new TextEncoder().encode("\n\n%PDF-1.4"))).toBe(true)
    expect(looksLikePdf(new TextEncoder().encode("<html>"))).toBe(false)
  })
})

/** A PDF whose pages are 100, 200, 300… points wide, so a page is recognisable by its width. */
async function samplePdf(pageCount: number, firstWidth = 100): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  for (let i = 0; i < pageCount; i++) doc.addPage([firstWidth + i * 100, 500])
  return doc.save()
}

async function widths(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes)
  return doc.getPages().map((p) => [p.getWidth(), p.getRotation().angle])
}

describe("building PDFs", () => {
  it("merges, reorders, rotates and extracts", async () => {
    const a = await openPdf(await samplePdf(3))
    const b = await openPdf(await samplePdf(2, 1000))
    if (!a.ok || !b.ok) throw new Error("sample PDFs should open")
    expect(a.pageCount).toBe(3)

    const merged = await buildPdf([
      { doc: b.doc, index: 1, rotation: 0 },
      { doc: a.doc, index: 0, rotation: 90 },
      { doc: a.doc, index: 2, rotation: 270 },
      { doc: b.doc, index: 0, rotation: 180 },
      { doc: a.doc, index: 1, rotation: 0 },
    ])
    expect(await widths(merged)).toEqual([
      [1100, 0],
      [100, 90],
      [300, 270],
      [1000, 180],
      [200, 0],
    ])

    const extracted = await buildPdf([{ doc: a.doc, index: 1, rotation: 0 }])
    expect(await widths(extracted)).toEqual([[200, 0]])
  })

  it("adds to a page's own rotation", async () => {
    const doc = await PDFDocument.create()
    doc.addPage([100, 500]).setRotation(degrees(270))
    const opened = await openPdf(await doc.save())
    if (!opened.ok) throw new Error("should open")
    expect(await widths(await buildPdf([{ doc: opened.doc, index: 0, rotation: 180 }]))).toEqual([[100, 90]])
  })

  it("refuses encrypted, empty and broken files", async () => {
    const encrypted = await PDFDocument.create()
    encrypted.addPage()
    encrypted.context.trailerInfo.Encrypt = encrypted.context.obj({ Filter: "Standard", V: 2, R: 3 })
    expect(await openPdf(await encrypted.save())).toMatchObject({ ok: false, reason: "encrypted" })

    expect(await openPdf(await (await PDFDocument.create()).save({ addDefaultPage: false }))).toMatchObject({ ok: false, reason: "empty" })
    expect(await openPdf(new TextEncoder().encode("not a pdf at all"))).toMatchObject({ ok: false, reason: "invalid" })
  })
})
