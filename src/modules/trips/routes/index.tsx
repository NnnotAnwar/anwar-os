import { Suspense } from "react"
import Link from "next/link"
import { Lock, Plus, SuitcaseRolling } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { TripsList } from "../components/trips-list"

/** /app/trips[?status=done]: trips under way and coming up; ?status=done adds the past ones. */
export default function TripsPage({ searchParams }: PageProps<"/app/trips">) {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl gap-4">
        <Suspense
          fallback={
            <SkeletonExit>
              <ListSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Trips searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Trips({ searchParams }: Pick<PageProps<"/app/trips">, "searchParams">) {
  const showPast = (await searchParams).status === "done"
  const trips = await actions.list.handler({ limit: 200 })
  const ahead = trips.filter((t) => t.status !== "done").length
  const past = trips.length - ahead

  return (
    <div className="grid gap-4">
      <PageHeader
        eyebrow="Travel"
        title="Trips"
        meta={trips.length > 0 ? `${ahead} ahead` : undefined}
        description={trips.length > 0 ? "Plan, tickets, documents, packing, money and weather for each trip, in one place." : undefined}
        actions={
          trips.length > 0 ? (
            <Link href="/app/trips/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              New trip
            </Link>
          ) : undefined
        }
      />
      {trips.length === 0 ? (
        <Empty />
      ) : (
        <>
          {ahead === 0 && !showPast && <p className="glass text-meta rounded-xl p-4 text-muted-foreground">Nothing planned right now. Where to next?</p>}
          <TripsList trips={trips} showPast={showPast} />
          {past > 0 && (
            <Link
              href={showPast ? "/app/trips" : "/app/trips?status=done"}
              transitionTypes={NAV_TAB}
              className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 justify-self-start text-muted-foreground md:h-9")}
            >
              {showPast ? "Hide past trips" : `Show past trips (${past})`}
            </Link>
          )}
        </>
      )}
    </div>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <SuitcaseRolling className="size-6" />
      </span>
      <h2 className="text-card-title">Plan your next trip</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Dates and destinations first; then the plan day by day, tickets from Files, a check of your passport&apos;s expiry, a packing list, the budget and the
        forecast. It shows up in Calendar, and osbot reminds you the evening before you leave.
      </p>
      <Link href="/app/trips/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
        <Plus />
        Add your first trip
      </Link>
      <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
        <Lock className="size-3.5" />
        Private: only you see your trips.
      </p>
    </section>
  )
}

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-56" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
