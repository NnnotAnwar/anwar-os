// osbot's inline mode (@osbot coffee in any chat): the owner's items as ready
// messages to share. Pure, unit-tested in inline.test.ts; inline.ts loads the rows.
//
// What can be shared is decided here and only here, by kind:
//   - links: the URL (Telegram makes the preview), never the private note on it;
//   - published notes (articles), public projects, /cv (when published), /now:
//     their public URL;
//   - private notes, ideas, tasks: their plain text, never a link into /app.
// Nothing else is ever loaded (no documents, maintenance, warranties, files, budget, journal, inbox,
// feedback, contacts, people, lent & borrowed or price watches), so nothing else can be offered.

import { scoreHit } from "@/core/search-rank"
import { markdownToText } from "@/lib/markdown"
import { excerptAround, matches } from "@/lib/search-text"

export const inlineKinds = ["link", "article", "note", "project", "page", "idea", "task"] as const
export type InlineKind = (typeof inlineKinds)[number]

export type InlineItem = {
  /** Unique in one answer and at most 64 bytes (Telegram's result id): `kind:id`. */
  id: string
  kind: InlineKind
  title: string
  /** One short line under the title in the result list. */
  description: string
  /** A public URL to share, or null. Never an /app/… or file URL. */
  url: string | null
  /** Plain text to share instead of a URL (private notes, ideas, tasks), or null. */
  text: string | null
  /** True when `text` was cut to INLINE_TEXT_MAX. */
  cut: boolean
  /** A picture for the result list, when the item already has a public one. */
  thumbnail: string | null
}

/** Results per answer (Telegram allows 50; a phone shows far fewer). */
export const INLINE_LIMIT = 20
/** Candidates asked of each source for a query. */
export const INLINE_PER_SOURCE = 10
/** Plain text is cut here: one Telegram message holds 4096 characters, the title included. */
export const INLINE_TEXT_MAX = 3800
const DESCRIPTION_MAX = 100

// --- rows, as the module actions return them (only the fields used) ---------

export type NoteRow = { id: string; title: string; body: string; isPublic: boolean; slug: string | null; excerpt: string }
export type LinkRow = { id: string; url: string; title: string; description: string; site_name: string; favicon_url: string }
export type ProjectRow = { id: string; title: string; slug: string; summary: string; isPublic: boolean; coverUrl: string | null }
export type IdeaRow = { id: string; title: string; body: string }
export type TaskRow = { id: string; title: string; notes: string; dueDate: string | null; doneAt: string | null }
export type CvProfileRow = { fullName: string; headline: string; isPublic: boolean } | null

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

function clip(s: string, max: number) {
  const line = oneLine(s)
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}

/** Joins the non-empty parts with " · ", cut to one result-list line. */
function describe(...parts: (string | null | undefined)[]) {
  return clip(parts.filter((p): p is string => Boolean(p && p.trim())).join(" · "), DESCRIPTION_MAX)
}

/**
 * Markdown as readable plain text, line breaks kept: links and pictures become
 * their text (so no file or app URL hidden in markdown is ever shared), list
 * marks become bullets. Cut at `max` characters on a word, with "…".
 */
export function shareableText(markdown: string, max = INLINE_TEXT_MAX): { text: string; cut: boolean } {
  const text = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*[-*+]\s+\[ \]\s*/gm, "☐ ")
    .replace(/^\s*[-*+]\s+\[[xX]\]\s*/gm, "☑ ")
    .replace(/^\s*[-*+]\s+/gm, "• ")
    .replace(/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/gm, "")
    .replace(/^ {0,3}#{1,6}\s+/gm, "")
    .replace(/^ {0,3}>\s?/gm, "")
    .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}*_])([*_])(?=\S)([^\n]*?\S)\2(?![\p{L}\p{N}])/gu, "$1$3")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
  if (text.length <= max) return { text, cut: false }
  const slice = text.slice(0, max - 1)
  const space = slice.search(/\s\S*$/)
  return { text: `${(space > max * 0.8 ? slice.slice(0, space) : slice).trimEnd()}…`, cut: true }
}

function https(url: string | null | undefined) {
  return url && /^https:\/\//i.test(url) ? url : null
}

export function noteItem(note: NoteRow, base: string, query = ""): InlineItem {
  const title = oneLine(note.title) || "Untitled"
  if (note.isPublic && note.slug) {
    const summary = note.excerpt.trim() || markdownToText(note.body)
    return {
      id: `article:${note.id}`,
      kind: "article",
      title,
      description: describe("Published", excerptAround(summary, query, 90)),
      url: `${base}/writing/${note.slug}`,
      text: null,
      cut: false,
      thumbnail: null,
    }
  }
  const { text, cut } = shareableText(note.body)
  return {
    id: `note:${note.id}`,
    kind: "note",
    title,
    description: describe("🔒 Private note", excerptAround(markdownToText(note.body), query, 80)),
    url: null,
    text,
    cut,
    thumbnail: null,
  }
}

export function linkItem(link: LinkRow): InlineItem {
  let host = link.url
  try {
    host = new URL(link.url).hostname.replace(/^www\./, "")
  } catch {}
  return {
    id: `link:${link.id}`,
    kind: "link",
    title: oneLine(link.title) || host,
    // The site's own description, never the owner's note on the link.
    description: describe(link.site_name || host, link.description),
    url: link.url,
    text: null,
    cut: false,
    thumbnail: https(link.favicon_url),
  }
}

/** Only public projects: a draft has no page to share. */
export function projectItem(project: ProjectRow, base: string): InlineItem | null {
  if (!project.isPublic) return null
  return {
    id: `project:${project.id}`,
    kind: "project",
    title: oneLine(project.title) || "Untitled",
    description: describe("Project", project.summary),
    url: `${base}/projects/${project.slug}`,
    text: null,
    cut: false,
    thumbnail: https(project.coverUrl),
  }
}

export function ideaItem(idea: IdeaRow, query = ""): InlineItem {
  const { text, cut } = shareableText(idea.body)
  return {
    id: `idea:${idea.id}`,
    kind: "idea",
    title: oneLine(idea.title) || "Untitled",
    description: describe("Idea", excerptAround(markdownToText(idea.body), query, 80)),
    url: null,
    text: text || null,
    cut,
    thumbnail: null,
  }
}

export function taskItem(task: TaskRow, query = ""): InlineItem {
  const { text, cut } = shareableText(task.notes)
  return {
    id: `task:${task.id}`,
    kind: "task",
    title: oneLine(task.title) || "Untitled",
    description: describe(task.doneAt ? "Done task" : task.dueDate ? `Task · due ${task.dueDate}` : "Task", excerptAround(task.notes, query, 70)),
    url: null,
    text: text || null,
    cut,
    thumbnail: null,
  }
}

/** The public pages worth sharing on their own: /now always, /cv once published. */
export function pageItems(cv: CvProfileRow, base: string): (InlineItem & { keywords: string[] })[] {
  const pages: (InlineItem & { keywords: string[] })[] = []
  if (cv?.isPublic) {
    pages.push({
      id: "page:cv",
      kind: "page",
      title: cv.fullName ? `CV · ${oneLine(cv.fullName)}` : "CV",
      description: describe("Public CV", cv.headline),
      url: `${base}/cv`,
      text: null,
      cut: false,
      thumbnail: null,
      keywords: ["cv", "resume", "résumé", "curriculum vitae", cv.fullName, cv.headline].filter(Boolean),
    })
  }
  pages.push({
    id: "page:now",
    kind: "page",
    title: "Now",
    description: "The /now page: what I'm focused on right now",
    url: `${base}/now`,
    text: null,
    cut: false,
    thumbnail: null,
    keywords: ["now", "now page", "focus", "current"],
  })
  return pages
}

/** A page matches when one of its keywords starts with the query, or (3+ characters) contains it. */
export function pageMatches(query: string, keywords: string[]) {
  const q = oneLine(query).toLocaleLowerCase()
  if (!q) return false
  return keywords.some((k) => k.toLocaleLowerCase().startsWith(q) || (q.length >= 3 && matches(k, q)))
}

/**
 * The best `limit` items across sources: by how well the title (then the
 * description) matches, ties in the sources' order and then each one's own.
 */
export function rankItems(query: string, sources: InlineItem[][], limit = INLINE_LIMIT): InlineItem[] {
  const all = sources.flatMap((items, s) =>
    items.map((item, i) => ({ item, s, i, score: scoreHit(query, { id: item.id, title: item.title, snippet: item.description, href: "" }) })),
  )
  all.sort((a, b) => b.score - a.score || a.s - b.s || a.i - b.i)
  const seen = new Set<string>()
  return all
    .filter(({ item }) => !seen.has(item.id) && seen.add(item.id))
    .slice(0, limit)
    .map(({ item }) => item)
}

/** Strips the matching-only fields a page carries. */
export function withoutKeywords(page: InlineItem & { keywords?: string[] }): InlineItem {
  const item = { ...page }
  delete item.keywords
  return item
}
