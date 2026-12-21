import "server-only"
import type { SearchProvider } from "@/core/module"
import { excerptAround } from "@/lib/search-text"
import { actions } from "./actions"
import { mediaProgress, progressLabel, stars } from "./lib/progress"
import { mediaKindLabels, mediaStatusLabels } from "./schema"

/** The viewer's books, films and series by title, author or director, notes or tags. */
export const search: SearchProvider = async (query, limit) => {
  const items = await actions.search.handler({ query, limit })
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    snippet: excerptAround(item.notes, query, 80) || undefined,
    meta: [
      mediaKindLabels[item.kind].one,
      item.creator,
      item.year !== null ? String(item.year) : "",
      mediaStatusLabels[item.status],
      item.status === "in_progress" ? (progressLabel(mediaProgress(item)) ?? "") : "",
    ].filter(Boolean),
    aside: stars(item.rating) || undefined,
    href: `/app/media/${item.id}`,
  }))
}
