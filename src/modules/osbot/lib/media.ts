// Books and films as osbot's /reading card shows them: one line per item in
// progress, with what the buttons need (pages for a book, the next episode
// for a series). Pure, unit-tested in media.test.ts.

import { mediaProgress, nextEpisode, progressLabel } from "@/modules/media/lib/progress"
import { mediaKindEmoji, type MediaItem, type MediaKind } from "@/modules/media/schema"

export type BotMedia = {
  id: string
  kind: MediaKind
  emoji: string
  title: string
  creator: string
  /** "p. 120 of 350 · 34 %", "S2 · E5"; "" when nothing is logged. */
  label: string
  /** Books with a page count: 0–100. */
  percent: number | null
  currentPage: number | null
  totalPages: number | null
  /** Series: the episode "+1 ep" logs. */
  next: { season: number; episode: number } | null
  rating: number | null
  url: string
}

export function botMedia(item: MediaItem, base: string): BotMedia {
  const progress = mediaProgress(item)
  return {
    id: item.id,
    kind: item.kind,
    emoji: mediaKindEmoji[item.kind],
    title: item.title,
    creator: item.creator,
    label: progressLabel(progress) ?? "",
    percent: progress?.kind === "pages" && progress.ratio !== null ? Math.round(progress.ratio * 100) : null,
    currentPage: item.currentPage,
    totalPages: item.totalPages,
    next: item.kind === "series" ? nextEpisode(item) : null,
    rating: item.rating,
    url: `${base}/app/media/${item.id}`,
  }
}
