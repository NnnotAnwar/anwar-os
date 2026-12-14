/**
 * Pure logic for the PDF tools: the page list (order, rotation, selection),
 * the page-range parser behind "Split" and output file names. No pdf-lib and
 * no DOM here, so it's cheap to import and unit-tested; the PDF work itself is
 * in ./pdf-build.
 */

export type Rotation = 0 | 90 | 180 | 270

/** One page in the working list: which file and page it came from, plus the user's extra rotation. */
export type PageItem = {
  id: string
  fileId: string
  /** 0-based page index in the source file. */
  index: number
  /** Clockwise rotation added on top of the page's own. */
  rotation: Rotation
}

/** An inclusive 1-based page range: { start: 3, end: 3 } is page 3. */
export type PageRange = { start: number; end: number }

export type RangeParse = { ok: true; ranges: PageRange[] } | { ok: false; error: string }

/** Files over this size get a warning: slow, and a phone may run out of memory. */
export const LARGE_FILE_BYTES = 100 * 1024 * 1024

/** Any angle (negative, over 360) folded onto 0, 90, 180 or 270. Off-grid angles snap to the nearest quarter turn. */
export function normalizeRotation(degrees: number): Rotation {
  if (!Number.isFinite(degrees)) return 0
  const quarter = Math.round(degrees / 90)
  return ((((quarter % 4) + 4) % 4) * 90) as Rotation
}

export function rotate(rotation: Rotation, by: number): Rotation {
  return normalizeRotation(rotation + by)
}

/** The page list for freshly added files, in file order then page order. */
export function pagesForFile(fileId: string, pageCount: number): PageItem[] {
  return Array.from({ length: pageCount }, (_, index) => ({ id: `${fileId}:${index}`, fileId, index, rotation: 0 }))
}

/** Moves the item at `from` to `to` (indices in the list as it is now). Out-of-range moves are no-ops. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list]
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** Moves one page `delta` places (−1 earlier, +1 later), stopping at either end. */
export function movePage(pages: readonly PageItem[], id: string, delta: number): PageItem[] {
  const from = pages.findIndex((p) => p.id === id)
  if (from === -1) return [...pages]
  const to = Math.min(pages.length - 1, Math.max(0, from + delta))
  return moveItem(pages, from, to)
}

/** Rotates the pages whose ids are in `ids` (all pages when omitted) by `by` degrees clockwise. */
export function rotatePages(pages: readonly PageItem[], ids: ReadonlySet<string>, by = 90): PageItem[] {
  return pages.map((p) => (ids.has(p.id) ? { ...p, rotation: rotate(p.rotation, by) } : p))
}

export function removePages(pages: readonly PageItem[], ids: ReadonlySet<string>): PageItem[] {
  return pages.filter((p) => !ids.has(p.id))
}

/** 1-based positions of the selected pages in the list's current order. */
export function selectedPositions(pages: readonly PageItem[], selected: ReadonlySet<string>): number[] {
  const out: number[] = []
  pages.forEach((p, i) => {
    if (selected.has(p.id)) out.push(i + 1)
  })
  return out
}

/** Sorted positions as ranges: [1, 2, 3, 5, 8, 9] → "1-3, 5, 8-9". */
export function describePositions(positions: readonly number[]): string {
  const sorted = [...new Set(positions)].sort((a, b) => a - b)
  const parts: string[] = []
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++
    parts.push(j === i ? `${sorted[i]}` : `${sorted[i]}-${sorted[j]}`)
    i = j + 1
  }
  return parts.join(", ")
}

/**
 * Reads ranges like "1-3, 5, 8-" against a document of `pageCount` pages.
 * Each comma (or semicolon, or new line) separated part becomes one range, and
 * for Split one output file. "8-" runs to the last page, "-3" starts at page 1.
 * En and em dashes count as hyphens and spaces around them are fine.
 */
export function parsePageRanges(input: string, pageCount: number): RangeParse {
  const parts = input
    .replace(/[–—−]/g, "-")
    .split(/[,;\n]/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) return { ok: false, error: "Enter pages or ranges, like 1-3, 5, 8-." }
  if (pageCount < 1) return { ok: false, error: "There are no pages to split." }

  const ranges: PageRange[] = []
  for (const part of parts) {
    const match = /^(\d*)\s*(-?)\s*(\d*)$/.exec(part)
    if (!match || (!match[1] && !match[3]) || (!match[2] && match[3] !== "")) {
      return { ok: false, error: `“${part}” isn't a page or a range. Use numbers like 5 or 1-3.` }
    }
    const [, a, dash, b] = match
    const start = a ? Number(a) : 1
    const end = dash ? (b ? Number(b) : pageCount) : start
    for (const page of [start, end]) {
      if (page < 1 || page > pageCount) {
        return {
          ok: false,
          error: `There's no page ${page}: the document has ${pageCount} ${pageCount === 1 ? "page" : "pages"}.`,
        }
      }
    }
    if (start > end) return { ok: false, error: `“${part}” runs backwards. Write it as ${end}-${start}.` }
    ranges.push({ start, end })
  }
  return { ok: true, ranges }
}

/** Every page on its own: the "Split every page" mode. */
export function everyPage(pageCount: number): PageRange[] {
  return Array.from({ length: pageCount }, (_, i) => ({ start: i + 1, end: i + 1 }))
}

/** 1-based positions covered by a range, in order. */
export function rangePositions({ start, end }: PageRange): number[] {
  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
}

/** "report.PDF" → "report"; keeps dots inside the name. */
export function fileStem(name: string): string {
  const stem = name.replace(/\.pdf$/i, "").trim()
  return stem || "document"
}

/** Strips characters Windows and macOS refuse in file names, and keeps the name a sane length. */
export function safeFileName(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  return (cleaned || "document").slice(0, 120).trim()
}

/** "report (pages 1-3).pdf", "report (page 5).pdf"; a long list collapses to "(12 pages)". */
export function pagesFileName(stem: string, positions: readonly number[]): string {
  const label = describePositions(positions)
  const count = new Set(positions).size
  const suffix = count === 1 ? `page ${label}` : label.length <= 40 ? `pages ${label}` : `${count} pages`
  return `${safeFileName(`${stem} (${suffix})`)}.pdf`
}

/**
 * The name the outputs are built from: the file's own name when every page
 * comes from one file, "merged" when they're mixed.
 */
export function outputStem(pages: readonly PageItem[], fileNames: ReadonlyMap<string, string>): string {
  const ids = new Set(pages.map((p) => p.fileId))
  if (ids.size === 1) {
    const [only] = ids
    return fileStem(fileNames.get(only) ?? "document")
  }
  return "merged"
}

/** The "Merge & download" name: "merged.pdf" for several files, "<name> (edited).pdf" for one. */
export function mergedFileName(pages: readonly PageItem[], fileNames: ReadonlyMap<string, string>): string {
  const stem = outputStem(pages, fileNames)
  return `${safeFileName(stem === "merged" ? stem : `${stem} (edited)`)}.pdf`
}

/** Makes names unique within one batch: a second "x.pdf" becomes "x (2).pdf". */
export function uniqueNames(names: readonly string[]): string[] {
  const seen = new Map<string, number>()
  return names.map((name) => {
    const key = name.toLowerCase()
    const count = (seen.get(key) ?? 0) + 1
    seen.set(key, count)
    return count === 1 ? name : name.replace(/(\.pdf)?$/i, ` (${count})$1`)
  })
}

/** 1 234 567 bytes → "1.2 MB". Binary units, labelled the way Finder and Explorer do. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  const units = ["KB", "MB", "GB"]
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")} ${units[unit]}`
}

/** True when the first KiB holds a "%PDF-" header (PDFs may have junk before it). */
export function looksLikePdf(head: Uint8Array): boolean {
  const text = String.fromCharCode(...head.subarray(0, 1024))
  return text.includes("%PDF-")
}
