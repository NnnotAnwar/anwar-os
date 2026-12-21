import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions } from "./actions"
import { formatRange } from "./lib/dates"
import { statusLabels } from "./lib/status"

/** Trips whose name, destination or notes contain the query. */
export const search: SearchProvider = async (query, limit) => {
  const trips = await actions.list.handler({ query, limit })
  return trips.map((trip) => ({
    id: trip.id,
    title: trip.name,
    snippet: trip.destinations.map((d) => d.name).join(" · ") || undefined,
    meta: [formatRange(trip.startsOn, trip.endsOn), statusLabels[trip.status]],
    href: `/app/trips/${trip.id}`,
  }))
}
