import "server-only"
import type { SearchProvider } from "@/core/module"
import { actions } from "./actions"

/** Parcels whose label or tracking number contains the query, archived ones too. */
export const search: SearchProvider = async (query, limit) => {
  const { parcels } = await actions.list.handler({ query, limit, includeArchived: true })
  return parcels.map((parcel) => ({
    id: parcel.id,
    title: parcel.title,
    meta: [parcel.carrierLabel, parcel.statusLabel, ...(parcel.label ? [parcel.numberLabel] : [])],
    href: `/app/parcels/${parcel.id}`,
  }))
}
