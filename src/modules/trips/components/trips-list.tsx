"use client"

import Link from "next/link"
import { Backpack, ChevronRightIcon } from "@/components/icons"
import { usePendingRemovals } from "@/components/list/pending"
import { NAV_FORWARD } from "@/components/motion"
import { formatRange } from "../lib/dates"
import type { TripSummary } from "../schema"
import { destinationsLine, StatusChip, TripThumb } from "./bits"

/** Trips grouped as the list shows them: under way, coming up, past. Deletes waiting for Undo are already gone. */
export function TripsList({ trips, showPast }: { trips: TripSummary[]; showPast: boolean }) {
  const removed = usePendingRemovals()
  const shown = trips.filter((t) => !removed.has(t.id))
  const groups = [
    {
      key: "ongoing",
      title: "Under way",
      trips: shown.filter((t) => t.status === "ongoing"),
    },
    {
      key: "planned",
      title: "Coming up",
      trips: shown.filter((t) => t.status === "planned"),
    },
    {
      key: "done",
      title: "Past trips",
      trips: showPast ? shown.filter((t) => t.status === "done") : [],
    },
  ].filter((g) => g.trips.length)

  return (
    <div className="grid gap-5">
      {groups.map((group) => (
        <section key={group.key} aria-labelledby={`trips-${group.key}`} className="grid gap-2">
          <h2 id={`trips-${group.key}`} className="text-eyebrow text-muted-foreground">
            {group.title}
          </h2>
          <ul className="motion-list grid gap-2">
            {group.trips.map((trip) => (
              <li key={trip.id}>
                <TripRow trip={trip} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function TripRow({ trip }: { trip: TripSummary }) {
  const places = destinationsLine(trip.destinations)
  return (
    <Link
      href={`/app/trips/${trip.id}`}
      transitionTypes={NAV_FORWARD}
      className="glass press flex min-h-16 items-center gap-3 rounded-xl p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:p-4"
    >
      <TripThumb coverFileId={trip.coverFileId} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body-strong truncate">{trip.name}</span>
        <span className="text-caption truncate text-muted-foreground tabular-nums">
          {formatRange(trip.startsOn, trip.endsOn)}
          {places && ` · ${places}`}
        </span>
        <span className="text-caption flex min-w-0 items-center gap-2 text-muted-foreground">
          <StatusChip status={trip.status} className="h-5 px-1.5" />
          {trip.status !== "done" && <span className="truncate">{trip.countdown}</span>}
          {trip.status !== "done" && trip.packing.total > 0 && (
            <span className="flex shrink-0 items-center gap-1 tabular-nums" aria-label={`${trip.packing.packed} of ${trip.packing.total} packed`}>
              <Backpack className="size-3.5" />
              {trip.packing.packed}/{trip.packing.total}
            </span>
          )}
        </span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
    </Link>
  )
}
