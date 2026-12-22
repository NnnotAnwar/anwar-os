import "server-only"
import type { SearchProvider } from "@/core/module"
import { formatMoney } from "@/modules/budget/lib/money"
import { actions } from "./actions"

/** Purchases whose name, shop, serial number or notes contain the query, with their status; expired ones too. */
export const search: SearchProvider = async (query, limit) => {
  const { items } = await actions.list.handler({ query, view: "all", limit })
  return items.map((item) => ({
    id: item.id,
    title: item.name,
    meta: [item.shop, item.status.detail, item.receipt ? "Receipt" : null].filter((m): m is string => Boolean(m)),
    aside: item.price ? formatMoney(item.price.minor, item.price.currency) : undefined,
    href: `/app/warranties/${item.id}`,
  }))
}
