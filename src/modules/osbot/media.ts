import "server-only"
import { z } from "zod"
import { runModuleAction } from "@/core/module-actions"
import { calendarDate } from "@/lib/time"
import { MediaInputError } from "@/modules/media/actions"
import { nextEpisode, tally, yearLine } from "@/modules/media/lib/progress"
import type { MediaItem, MediaStats } from "@/modules/media/schema"
import { botMedia, type BotMedia } from "./lib/media"

// osbot's /reading: the books, films and series in progress, with Page… for a
// book, +1 ep for a series and ✓ Done (then a rating) for any of them, through
// the media module's own actions (setProgress, setStatus). Runs inside
// actAs(owner) (api.ts).

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

/** The card shows this many; more live in the app. */
const SHOWN = 8

export type MediaCard = {
  items: BotMedia[]
  /** In progress in all, when there are more than listed. */
  total: number
  /** "2026: 14 books, 31 films" (finished this year). */
  year: string
  url: string
}

export async function mediaCard(timezone: string, now = new Date()): Promise<MediaCard> {
  const [items, stats] = await Promise.all([
    runModuleAction<MediaItem[]>("media", "list", { status: ["in_progress"], limit: 100 }),
    runModuleAction<MediaStats>("media", "stats", {}),
  ])
  const base = baseUrl()
  return {
    items: items.slice(0, SHOWN).map((item) => botMedia(item, base)),
    total: items.length,
    year: yearLine(tally(calendarDate(now, timezone).year, stats.years)),
    url: `${base}/app/media`,
  }
}

export const mediaProgressInput = z
  .object({
    id: z.uuid(),
    /** A book: the page the owner is on, optionally with the page count ("120/350"). */
    page: z.number().int().min(0).max(100_000).optional(),
    totalPages: z.number().int().min(1).max(100_000).optional(),
    /** A series: the next episode after the last one logged. */
    nextEpisode: z.literal(true).optional(),
  })
  .refine((v) => (v.page !== undefined ? 1 : 0) + (v.nextEpisode ? 1 : 0) === 1, "Send a page or nextEpisode.")

export const mediaDoneInput = z.object({
  id: z.uuid(),
  /** 1–5 stars; null or missing: not rated. */
  rating: z.number().int().min(1).max(5).nullable().optional(),
})

/** Page… / +1 ep, then the card to redraw, with the item as it stands now. */
export async function logMedia(input: z.infer<typeof mediaProgressInput>, timezone: string) {
  let patch: Record<string, number>
  if (input.nextEpisode) {
    const item = await runModuleAction<MediaItem | null>("media", "get", { id: input.id })
    if (!item) throw new MediaInputError("That item no longer exists.")
    patch = nextEpisode(item)
  } else {
    patch = { currentPage: input.page!, ...(input.totalPages ? { totalPages: input.totalPages } : {}) }
  }
  const { item } = await runModuleAction<{ item: MediaItem }>("media", "setProgress", { id: input.id, ...patch })
  return { item: botMedia(item, baseUrl()), ...(await mediaCard(timezone)) }
}

/** ✓ Done (with the rating picked): done today, then the card without it. */
export async function finishMedia(input: z.infer<typeof mediaDoneInput>, timezone: string) {
  const { item } = await runModuleAction<{ item: MediaItem }>("media", "setStatus", {
    id: input.id,
    status: "done",
    ...(input.rating !== undefined ? { rating: input.rating } : {}),
  })
  return { item: botMedia(item, baseUrl()), ...(await mediaCard(timezone)) }
}
