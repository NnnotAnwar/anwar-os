import Link from "next/link"
import { cn } from "@/lib/utils"
import { activeParcels } from "../actions"
import { StatusChip, StatusIcon } from "../components/bits"
import { cardLine, pickupSoon } from "../lib/summary"

const SHOWN = 3

/**
 * Today: parcels ready for pickup, then those on the way. With none the tile
 * hides itself: Today hides a widget section that renders `data-widget-empty`.
 */
export async function ActiveParcels() {
  const { today, parcels } = await activeParcels()
  if (parcels.length === 0) return <span data-widget-empty hidden />
  const more = parcels.length - SHOWN
  return (
    <div className="grid gap-1">
      <ul className="motion-list grid gap-1">
        {parcels.slice(0, SHOWN).map((parcel) => (
          <li key={parcel.id}>
            <Link
              href={`/app/parcels/${parcel.id}`}
              className="press -mx-2 flex min-h-12 items-center gap-3 rounded-lg px-2 py-1 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <StatusIcon status={parcel.status} tone={parcel.tone} />
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="text-body-strong truncate">{parcel.title}</span>
                <span className={cn("text-caption line-clamp-2", pickupSoon(parcel, today) ? "text-warning-text" : "text-muted-foreground")}>{cardLine(parcel, today)}</span>
              </span>
              <StatusChip label={parcel.statusLabel} tone={parcel.tone} className="max-sm:hidden" />
            </Link>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <Link href="/app/parcels" className="text-caption w-fit rounded py-1 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
          {more === 1 ? "1 more parcel" : `${more} more parcels`}
        </Link>
      )}
    </div>
  )
}
