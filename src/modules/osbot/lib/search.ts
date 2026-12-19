// The global search's answer (grouped by module) as one ranked list for osbot's
// /find card. Pure, unit-tested in search.test.ts.

import { scoreHit, type SearchResponse } from "@/core/search-rank"

export type FoundItem = {
  /** Module id, for the bot's icon ("notes", "tasks"…). */
  module: string
  moduleName: string
  title: string
  /** One short fact: a date, a list, an amount. */
  meta: string | null
  url: string
}

/**
 * The best `limit` hits across modules: by how well each matches (scoreHit),
 * ties in the groups' order (strongest group first) and then each module's own.
 * `more` says whether anything was left out.
 */
export function topHits(result: Pick<SearchResponse, "query" | "groups">, limit: number, base: string): { items: FoundItem[]; more: boolean } {
  const all = result.groups.flatMap((group, g) =>
    group.hits.map((hit, i) => ({ group, hit, g, i, score: scoreHit(result.query, hit) })),
  )
  all.sort((a, b) => b.score - a.score || a.g - b.g || a.i - b.i)
  const items = all.slice(0, limit).map(({ group, hit }) => ({
    module: group.moduleId,
    moduleName: group.moduleName,
    title: hit.title.trim() || "Untitled",
    meta: hit.meta?.find((m) => m.trim()) ?? hit.aside ?? null,
    url: `${base}${hit.href}`,
  }))
  return { items, more: all.length > limit || result.groups.some((group) => group.more) }
}
