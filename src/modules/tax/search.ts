import "server-only"
import type { SearchHit, SearchProvider } from "@/core/module"
import { actions, searchItems } from "./actions"
import { statusLabels } from "./lib/labels"

/** "2026" / "tax 2026" → that year; "tax" / "daně" → every year; null → no year hits. */
function yearQuery(query: string): string | null {
  const q = query.trim().toLowerCase()
  const year = /^(?:tax|taxes|daň|daně|dane)?\s*(\d{4})$/.exec(q)?.[1]
  if (year) return year
  return /^(?:tax|taxes|daň|daně|dane|přiznání|priznani)$/.test(q) ? "" : null
}

/** Tax years ("2026", "tax 2026") and checklist papers by title or Czech name ("potvrzení"). */
export const search: SearchProvider = async (query, limit) => {
  const hits: SearchHit[] = []
  const year = yearQuery(query)
  if (year !== null) {
    for (const y of await actions.listYears.handler({})) {
      if (year && String(y.year) !== year) continue
      const needed = y.counts.total - y.counts.notNeeded
      hits.push({
        id: `year:${y.year}`,
        title: `Tax year ${y.year}`,
        meta: [`${y.counts.ready} of ${needed} papers`, y.main.label],
        href: `/app/tax/${y.year}`,
      })
    }
  }
  for (const item of await searchItems(query, limit)) {
    hits.push({ id: item.id, title: item.title, meta: [`Tax ${item.year}`, statusLabels[item.status]], href: `/app/tax/${item.year}#paper-${item.id}` })
  }
  return hits.slice(0, limit)
}
