// How far along a book or series is, and the yearly tally ("2026: 14 books,
// 31 films"). Pure, unit-tested in progress.test.ts; shared by the app, /now
// and osbot.

import type { MediaItem, MediaKind, MediaYearCount } from "../schema"

export type MediaProgress =
  | { kind: "pages"; current: number; total: number | null; ratio: number | null }
  | { kind: "episode"; season: number | null; episode: number }
  | null

type ProgressFields = Pick<MediaItem, "kind" | "currentPage" | "totalPages" | "season" | "episode">

export function mediaProgress(item: ProgressFields): MediaProgress {
  if (item.kind === "book") {
    if (item.currentPage === null) return null
    const total = item.totalPages
    const ratio = total ? Math.max(0, Math.min(1, item.currentPage / total)) : null
    return { kind: "pages", current: item.currentPage, total, ratio }
  }
  if (item.kind === "series" && item.episode !== null) {
    return { kind: "episode", season: item.season, episode: item.episode }
  }
  return null
}

/** "p. 120 of 350 · 34 %", "p. 120", "S2 · E5", "E12"; null when there's nothing to say. */
export function progressLabel(progress: MediaProgress): string | null {
  if (!progress) return null
  if (progress.kind === "pages") {
    if (progress.total === null || progress.ratio === null) return `p. ${progress.current}`
    return `p. ${progress.current} of ${progress.total} · ${Math.round(progress.ratio * 100)} %`
  }
  return progress.season !== null ? `S${progress.season} · E${progress.episode}` : `E${progress.episode}`
}

/** The episode after `item`'s: E5 → E6, nothing yet → S1 E1 (season kept as is). */
export function nextEpisode(item: Pick<MediaItem, "season" | "episode">): { season: number; episode: number } {
  return { season: item.season ?? 1, episode: (item.episode ?? 0) + 1 }
}

const words: Record<MediaKind, [string, string]> = {
  book: ["book", "books"],
  film: ["film", "films"],
  series: ["series", "series"],
}

/** "14 books, 31 films, 1 series"; kinds with none are left out, "nothing yet" when all are. */
export function countLine(count: Pick<MediaYearCount, MediaKind>): string {
  const parts = (["book", "film", "series"] as const)
    .filter((k) => count[k] > 0)
    .map((k) => `${count[k]} ${count[k] === 1 ? words[k][0] : words[k][1]}`)
  return parts.length ? parts.join(", ") : "nothing yet"
}

/** "2026: 14 books, 31 films". */
export function yearLine(count: MediaYearCount): string {
  return `${count.year}: ${countLine(count)}`
}

export type YearGroup<T> = { year: number | null; items: T[] }

/**
 * Done items by the year they were finished, newest year first, in the order
 * given within a year; items without a finish date last (year null).
 */
export function groupByYear<T extends Pick<MediaItem, "finishedOn">>(items: readonly T[]): YearGroup<T>[] {
  const groups = new Map<number | null, T[]>()
  for (const item of items) {
    const year = item.finishedOn ? Number(item.finishedOn.slice(0, 4)) : null
    const list = groups.get(year)
    if (list) list.push(item)
    else groups.set(year, [item])
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === null ? 1 : b === null ? -1 : b - a))
    .map(([year, list]) => ({ year, items: list }))
}

/** The tally of `items` (done ones) per finish year; for a year that has no row in `years`. */
export function tally(year: number, years: readonly MediaYearCount[]): MediaYearCount {
  return years.find((y) => y.year === year) ?? { year, book: 0, film: 0, series: 0 }
}

/** How many of `items` there are per kind: a year group's tally from what's listed (a search narrows it). */
export function countItems(items: readonly Pick<MediaItem, "kind">[]): Pick<MediaYearCount, MediaKind> {
  const count = { book: 0, film: 0, series: 0 }
  for (const item of items) count[item.kind]++
  return count
}

/** "★ 4.2 avg · 18 rated"; null when none of `items` has a rating. */
export function ratingLine(items: readonly Pick<MediaItem, "rating">[]): string | null {
  const rated = items.flatMap((i) => (i.rating === null ? [] : [i.rating]))
  if (!rated.length) return null
  const avg = rated.reduce((a, b) => a + b, 0) / rated.length
  return `★ ${avg.toFixed(1)} avg · ${rated.length} rated`
}

/** Highest rating first, unrated last; ties keep the order given (the latest finish first). */
export function byRating<T extends Pick<MediaItem, "rating">>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
}

/** "★★★★☆" for 4 of 5; "" when unrated. */
export function stars(rating: number | null, max = 5): string {
  if (rating === null) return ""
  const n = Math.max(0, Math.min(max, Math.round(rating)))
  return "★".repeat(n) + "☆".repeat(max - n)
}
