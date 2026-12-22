import { Suspense } from "react"
import { Page } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { savedBoards } from "../actions"
import { LiveBoards } from "../components/live-boards"
import { StopEditor } from "../components/stop-editor"
import { MAX_STOPS } from "../schema"

/** /app/transport: the saved stops' full boards (live), and adding a stop. */
export default function TransportPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl grid-cols-1 gap-4">
        <PageHeader
          eyebrow="Getting around"
          title="Transport"
          description="Next departures from your Prague stops, live from PID. On Today too, and in osbot with /bus."
        />
        <Suspense fallback={<BoardsSkeleton />}>
          <Body />
        </Suspense>
      </div>
    </Page>
  )
}

async function Body() {
  const data = await savedBoards({ limit: 8 })
  if (!data.enabled) {
    return (
      <section className="glass grid gap-2 rounded-xl p-4 md:p-5" aria-labelledby="off-title">
        <h2 id="off-title" className="text-card-title">
          Departures are off
        </h2>
        <p className="text-meta text-muted-foreground">
          They come from Golemio, Prague&apos;s open data, which needs a free API key. Add <code>GOLEMIO_API_KEY</code> on the server (docs/DEPLOY.md,
          &ldquo;Prague departures&rdquo;) and restart the app.
        </p>
      </section>
    )
  }
  const full = data.stops.length >= MAX_STOPS
  return (
    <>
      {data.stops.length === 0 ? (
        <section className="glass grid gap-1 rounded-xl p-4 md:p-5" aria-labelledby="empty-title">
          <h2 id="empty-title" className="text-card-title">
            No stops yet
          </h2>
          <p className="text-meta text-muted-foreground">
            Add the stops you use, with the platforms going your way. Their next departures show here, on Today and in osbot.
          </p>
        </section>
      ) : (
        <section aria-labelledby="boards-title" className="grid gap-2">
          <h2 id="boards-title" className="text-eyebrow text-muted-foreground">
            Your stops
          </h2>
          {/* A new key when the stops change (added, edited, moved) starts the live boards from the new list. */}
          <LiveBoards key={JSON.stringify(data.stops)} initial={data} scope="page" />
          {data.stops.length > 1 && <p className="text-caption text-muted-foreground">The first stop is the one in osbot&apos;s morning brief.</p>}
        </section>
      )}
      <section id="add" aria-labelledby="add-title" className="glass grid scroll-mt-20 gap-3 rounded-xl p-4 md:p-5">
        <h2 id="add-title" className="text-card-title">
          Add a stop
        </h2>
        {full ? <p className="text-meta text-muted-foreground">That&apos;s {MAX_STOPS} stops, the most there can be. Remove one to add another.</p> : <StopEditor />}
      </section>
    </>
  )
}

function BoardsSkeleton() {
  return (
    <div className="contents" aria-hidden>
      {Array.from({ length: 2 }, (_, i) => (
        <div key={i} className="glass grid gap-3 rounded-xl p-4 md:p-5">
          <Skeleton className="h-5 w-40" />
          {Array.from({ length: 4 }, (_, j) => (
            <div key={j} className="flex items-center gap-2.5">
              <Skeleton className="h-6 w-9 rounded-md" />
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-12" />
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
