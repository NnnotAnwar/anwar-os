import Link from "next/link"
import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { MiniAppFrame } from "@/components/telegram/mini-app-frame"
import { Skeleton } from "@/components/ui/skeleton"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/trips/actions"
import { ListSkeleton } from "../today/_components/bits"
import { TripScreen } from "./_components/trip-screen"
import { pickTrip, tripsAhead } from "./_lib/trip"

export const metadata = { title: "Trip" }

/**
 * osbot's Trip Mini App (startapp=trip, the 📱 button on the departure card and
 * the brief, or More on Today): the trip under way, or the next one; ?trip=…
 * picks another of the trips ahead.
 */
export default function TripMiniAppPage({ searchParams }: PageProps<"/tg/trip">) {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/today" label="Today" />
      <MiniAppFrame title="Trip" fullAppHref="/app/trips" sections={[]}>
        <Suspense fallback={<TripSkeleton />}>
          <Body searchParams={searchParams} />
        </Suspense>
      </MiniAppFrame>
    </div>
  )
}

async function Body({ searchParams }: Pick<PageProps<"/tg/trip">, "searchParams">) {
  await requireMiniAppViewer("/tg/trip")
  const { trip: wanted } = await searchParams
  const ahead = tripsAhead(await actions.list.handler({ limit: 200 }))
  const current = pickTrip(ahead, typeof wanted === "string" ? wanted : null)
  const trip = current && (await actions.get.handler({ id: current.id }))
  if (!trip) return <NoTrips />
  return <TripScreen trip={trip} choices={ahead.map((t) => ({ id: t.id, name: t.name, countdown: t.countdown }))} />
}

function NoTrips() {
  return (
    <div className="glass grid justify-items-center gap-2 rounded-xl px-6 py-10 text-center">
      <p className="text-card-title">No trips ahead</p>
      <p className="text-small max-w-xs text-muted-foreground">
        Plan one in the full app: dates, the plan, tickets and a packing list. It shows up here when it&apos;s coming up.
      </p>
      <Link
        href="/tg/today"
        replace
        className="text-small mt-2 inline-flex h-11 items-center rounded-lg px-3 text-text-accent outline-none hover:underline underline-offset-4 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Back to Today
      </Link>
    </div>
  )
}

function TripSkeleton() {
  return (
    <div className="grid gap-5" aria-hidden>
      <Skeleton className="h-28 rounded-xl" />
      <ListSkeleton rows={3} />
      <ListSkeleton rows={2} />
    </div>
  )
}
