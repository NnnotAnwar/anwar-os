import Link from "next/link"
import { savedBoards, TODAY_DEPARTURES } from "../actions"
import { LiveBoards } from "../components/live-boards"

/**
 * Today: the next departures from the saved stops in their time window now
 * (up to three stops), live every 30 s while visible. Hidden (Today hides a
 * widget section that renders `data-widget-empty`) when departures are off
 * (no GOLEMIO_API_KEY) or no stop is in its window; a nudge to save one when
 * there are none. Golemio is behind a 4 s timeout and a 25 s cache
 * (client.ts), so a slow answer holds this tile only.
 */
export async function TransportToday() {
  const data = await savedBoards({ today: true, limit: TODAY_DEPARTURES })
  if (!data.enabled) return <span data-widget-empty hidden />
  if (data.stops.length === 0) {
    return (
      <p className="text-meta text-muted-foreground">
        Save a stop to see its next trams and buses here.{" "}
        <Link href="/app/transport#add" className="relative text-text-accent underline-offset-4 touch-target hover:underline">
          Add a stop
        </Link>
      </p>
    )
  }
  if (data.boards.length === 0) return <span data-widget-empty hidden />
  return <LiveBoards initial={data} scope="today" />
}
