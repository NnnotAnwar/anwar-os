import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions, watchHref } from "./actions"

/** Watches whose product name, shop or link contains the query, with their price. */
export const search: SearchProvider = async (query, limit) => {
  const { watches } = await actions.list.handler({ query, limit, includeStopped: true })
  return watches.map((watch) => ({
    id: watch.id,
    title: watch.title,
    meta: [watch.shop, watch.active ? (watch.status === "unavailable" ? "Price unavailable" : "Watching") : "Stopped"],
    aside: watch.priceLabel ?? undefined,
    href: watchHref(watch.id),
  }))
}
