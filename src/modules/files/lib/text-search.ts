// Text search inside files: limits, which files can be read, the Postgres
// query built from what people type, and how a file's text status reads.
// Pure (client-safe); the reading itself is in ./extract.ts, the background
// work in ../text-index.ts.
import type { FileTextMethod, FileTextStatus } from "@/db/schema/files"

export type { FileTextMethod, FileTextStatus }

export const TEXT_LIMITS = {
  /** Characters kept per file (same cap as a markdown document). */
  maxChars: 200_000,
  /** Largest file read, by kind. Bigger ones are skipped, never half-read. */
  maxBytes: { text: 5 * 1024 * 1024, pdf: 50 * 1024 * 1024, image: 20 * 1024 * 1024 },
  /** Pages of a PDF whose own text is read. */
  pdfPages: 500,
  /** Pages (or images) read with OCR per file: scans are slow to read. */
  ocrPages: 20,
  /** Larger images are skipped: decoding them takes too much memory. */
  maxPixels: 40_000_000,
  /** One file, start to finish. */
  timeoutMs: 3 * 60 * 1000,
  /** Runs before a file is marked failed (a file that crashes or hangs the indexer). */
  maxAttempts: 3,
  /** A claim older than this belongs to a run that died; the next run takes it over. */
  staleClaimMinutes: 15,
} as const

/** Why a file has no text. Same words as the trigger in db/migrations/*_file_text_rls.sql. */
export const PERSONAL_REASON = "Personal document: not indexed"

export type TextKind = "text" | "pdf" | "image"

const TEXT_TYPES = ["text/plain", "text/markdown", "text/csv", "application/json"]
/** What the OCR engine decodes. HEIC, AVIF and SVG aren't read. */
const OCR_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"]
/** Every type whose text is read; the rest are skipped. */
export const READABLE_TYPES: readonly string[] = ["application/pdf", ...TEXT_TYPES, ...OCR_IMAGE_TYPES]

/** How a file's text is read, or null when it can't be. */
export function textKind(mime: string): TextKind | null {
  if (mime === "application/pdf") return "pdf"
  if (TEXT_TYPES.includes(mime)) return "text"
  if (OCR_IMAGE_TYPES.includes(mime)) return "image"
  return null
}

export const NOT_READ_REASON = "This type of file isn't read"

/**
 * Text as stored: no NUL or other control characters (Postgres text can't
 * hold NUL), spaces collapsed, at most two line breaks in a row, capped.
 */
export function cleanText(raw: string, max: number = TEXT_LIMITS.maxChars): string {
  const text = raw
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    // Soft hyphens and zero-width characters split words in PDFs' text.
    .replace(/[­​-‍⁠﻿]/g, "")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (text.length <= max) return text
  // Don't end on half a surrogate pair.
  const cut = text.slice(0, max)
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut
}

/**
 * Words of a query for the full-text search, at most 8: split on spaces,
 * punctuation trimmed from both ends ("IBAN:" → "IBAN"), tsquery syntax
 * removed. Inner punctuation stays, so "12/2026" or "e-mail" reach Postgres's
 * parser whole, the way it read the file.
 */
export function queryWords(query: string): string[] {
  const words = query
    .normalize("NFC")
    .split(/\s+/)
    .map((w) =>
      w
        .replace(/[&|!():*<>'"\\]/g, "")
        .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
        .slice(0, 64),
    )
    .filter(Boolean)
  // Lone letters ("č." in "Smlouva č. 12") find everything; keep them only if that's all there is.
  const long = words.filter((w) => [...w].length >= 2)
  return [...new Set(long.length ? long : words)].slice(0, 8)
}

/**
 * A to_tsquery() string for the app.files_text configuration: every word,
 * each as a prefix ("najem" finds "nájemní"), all required. Words are quoted
 * and carry no quotes or tsquery operators. Null when there is nothing to
 * look for.
 */
export function toTsQuery(query: string): string | null {
  const words = queryWords(query)
  return words.length ? words.map((w) => `'${w}':*`).join(" & ") : null
}

export type FileTextState = {
  status: FileTextStatus
  method: FileTextMethod | null
  reason: string
  pages: number | null
  chars: number
  /** The indexer is reading it right now. */
  working: boolean
  extractedAt: string | null
}

const methodText: Record<FileTextMethod, string> = {
  text: "Text file",
  pdf: "PDF text",
  ocr: "Read with OCR",
}

/** The line under "Text" in a file's details: "Text extracted ✓", "Waiting…", "Skipped: …". */
export function textStatusLine(state: FileTextState | null): { label: string; detail: string; tone: "ok" | "muted" | "bad" } {
  if (!state) return { label: "Not indexed yet", detail: "Search can't find it by its contents yet.", tone: "muted" }
  const count = new Intl.NumberFormat("en").format(state.chars)
  switch (state.status) {
    case "pending":
      return state.working
        ? { label: "Extracting text…", detail: "Reading it in the background.", tone: "muted" }
        : { label: "Waiting to extract text", detail: "It's in the queue.", tone: "muted" }
    case "indexed":
      if (state.chars === 0) return { label: "No text found", detail: state.reason || "Nothing readable in it.", tone: "muted" }
      return {
        label: "Text extracted ✓",
        detail: [
          state.method ? methodText[state.method] : null,
          state.pages ? `${state.pages} ${state.pages === 1 ? "page" : "pages"}` : null,
          `${count} characters`,
          state.reason || null,
        ]
          .filter(Boolean)
          .join(" · "),
        tone: "ok",
      }
    case "failed":
      return { label: "Text extraction failed", detail: state.reason || "Something went wrong.", tone: "bad" }
    case "skipped":
      return { label: "Not indexed", detail: state.reason || "This file isn't read.", tone: "muted" }
  }
}

export type TextOverview = {
  total: number
  indexed: number
  pending: number
  failed: number
  skipped: number
  /** Files with no text row at all (uploaded before text search): the backfill's work. */
  missing: number
  /** The indexer is working right now (in this server process). */
  running: boolean
}

/** Share of files whose reading is done (indexed, failed or skipped), 0–1. */
export function textProgress(o: Pick<TextOverview, "total" | "pending" | "missing">): number {
  if (o.total === 0) return 1
  return Math.max(0, Math.min(1, (o.total - o.pending - o.missing) / o.total))
}
