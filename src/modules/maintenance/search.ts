import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions } from "./actions"
import { categoryLabels } from "./lib/categories"

/** Items whose title (or category, "car") contains the query, with their status. Finished one-offs too. */
export const search: SearchProvider = async (query, limit) => {
  const { items } = await actions.list.handler({ query, limit, includeDone: true })
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    meta: [categoryLabels[item.category], item.status.detail],
    href: `/app/maintenance/${item.id}`,
  }))
}
