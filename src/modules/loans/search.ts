import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions } from "./actions"

/** Entries whose thing, who or note contains the query, open and closed, with where they stand. Owner only (RLS). */
export const search: SearchProvider = async (query, limit) => {
  const { loans } = await actions.list.handler({ query, limit })
  return loans.map((loan) => ({
    id: loan.id,
    title: loan.title,
    meta: [loan.direction === "lent" ? `Lent to ${loan.name}` : `Borrowed from ${loan.name}`, loan.state.tone === "overdue" ? loan.state.label : loan.state.detail],
    href: `/app/loans/${loan.id}`,
  }))
}
