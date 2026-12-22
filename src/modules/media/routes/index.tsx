import { Suspense } from "react"
import Link from "next/link"
import { Hourglass, Plus } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { calendarDate } from "@/lib/time"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { MediaList } from "../components/media-list"
import { MediaSearch } from "../components/media-search"
import { countLine, tally } from "../lib/progress"
import { mediaKindLabels, mediaKinds, mediaStatusLabels, type MediaKind, type MediaStatus, type MediaYearCount } from "../schema"

const views = [
  { id: "progress", status: "in_progress", label: mediaStatusLabels.in_progress },
  { id: "want", status: "want", label: mediaStatusLabels.want },
  { id: "done", status: "done", label: mediaStatusLabels.done },
  { id: "dropped", status: "dropped", label: mediaStatusLabels.dropped },
] as const satisfies readonly { id: string; status: MediaStatus; label: string }[]

type View = (typeof views)[number]

export default function MediaPage({ searchParams }: PageProps<"/app/media">) {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-4xl gap-4">
        <Suspense
          fallback={
            <SkeletonExit>
              <MediaSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Media searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

function parseKind(value: unknown): MediaKind | null {
  return typeof value === "string" && (mediaKinds as readonly string[]).includes(value) ? (value as MediaKind) : null
}

type Sort = "recent" | "rating"

function href(view: View["id"], kind: MediaKind | null, q: string, sort: Sort = "recent") {
  const p = new URLSearchParams()
  if (view !== "progress") p.set("view", view)
  if (kind) p.set("kind", kind)
  if (q) p.set("q", q)
  // Top rated belongs to Done; another view starts in its own order.
  if (view === "done" && sort === "rating") p.set("sort", "rating")
  const qs = p.toString()
  return (qs ? `/app/media?${qs}` : "/app/media") as `/app/media${string}`
}

/** One kind's count only, when the list is filtered to that kind. */
function onlyKind(count: MediaYearCount, kind: MediaKind | null): MediaYearCount {
  if (!kind) return count
  return { year: count.year, book: 0, film: 0, series: 0, [kind]: count[kind] }
}

async function Media({ searchParams }: Pick<PageProps<"/app/media">, "searchParams">) {
  const [viewer, params, stats] = await Promise.all([requireViewer(), searchParams, actions.stats.handler({})])
  const kind = parseKind(params.kind)
  const q = typeof params.q === "string" ? params.q.trim().slice(0, 100) : ""
  // Nothing in progress: open on the want list instead of an empty page.
  const fallback = stats.statuses.in_progress === 0 && stats.statuses.want > 0 ? "want" : "progress"
  const view = views.find((v) => v.id === params.view) ?? views.find((v) => v.id === fallback)!
  const items = await actions.list.handler({
    status: [view.status],
    kind: kind ? [kind] : undefined,
    query: q || undefined,
    limit: 500,
  })
  const sort: Sort = view.id === "done" && params.sort === "rating" ? "rating" : "recent"
  const year = calendarDate(new Date(), viewer.timezone).year
  const thisYear = onlyKind(tally(year, stats.years), kind)
  const total = Object.values(stats.statuses).reduce((a, b) => a + b, 0)

  return (
    <div className="grid gap-4">
      <PageHeader
        eyebrow="Read, watched, next"
        title="Books & films"
        meta={total > 0 ? `${year}: ${countLine(thisYear)}` : undefined}
        description="What you're reading and watching, what's next, and what you thought. What's in progress shows on your /now page unless you hide it."
        actions={
          <Link
            href={kind ? `/app/media/new?kind=${kind}` : "/app/media/new"}
            transitionTypes={NAV_FORWARD}
            className={cn(buttonVariants({ size: "lg" }), "max-md:h-11")}
          >
            <Plus />
            Add
          </Link>
        }
      />

      <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
        <div className="segmented max-md:w-full" role="group" aria-label="Show">
          {views.map((v) => (
            <Link
              key={v.id}
              href={href(v.id, kind, q)}
              transitionTypes={NAV_TAB}
              aria-current={view.id === v.id ? "page" : undefined}
              className={cn(
                "text-small flex h-11 items-center justify-center gap-1 rounded-lg px-2.5 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:flex-1 max-md:px-1 md:h-8",
                view.id === v.id && "segment-active text-foreground",
              )}
            >
              {v.label}
              {stats.statuses[v.status] > 0 && (
                <span className="text-micro text-muted-foreground tabular-nums max-sm:hidden">{stats.statuses[v.status]}</span>
              )}
            </Link>
          ))}
        </div>
        <div className="segmented max-md:w-full" role="group" aria-label="Kind">
          {([null, ...mediaKinds] as const).map((k) => (
            <Link
              key={k ?? "all"}
              href={href(view.id, k, q, sort)}
              transitionTypes={NAV_TAB}
              aria-current={kind === k ? "page" : undefined}
              className={cn(
                "text-small flex h-11 items-center justify-center rounded-lg px-2.5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:flex-1 md:h-8",
                kind === k && "segment-active text-foreground",
              )}
            >
              {k ? mediaKindLabels[k].many : "All"}
            </Link>
          ))}
        </div>
      </div>

      {total > 0 && <MediaSearch initialQuery={q} />}

      {view.id === "done" && items.length > 1 && (
        <div className="segmented w-fit max-md:w-full" role="group" aria-label="Order">
          {(
            [
              ["recent", "Recent"],
              ["rating", "Top rated"],
            ] as const
          ).map(([s, label]) => (
            <Link
              key={s}
              href={href("done", kind, q, s)}
              transitionTypes={NAV_TAB}
              aria-current={sort === s ? "page" : undefined}
              className={cn(
                "text-small flex h-11 items-center justify-center rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:flex-1 md:h-8",
                sort === s && "segment-active text-foreground",
              )}
            >
              {label}
            </Link>
          ))}
        </div>
      )}

      {items.length > 0 ? (
        <MediaList
          key={`${view.id}-${kind ?? "all"}-${q}-${sort}`}
          items={items}
          grouped={view.id === "done"}
          sort={sort}
          locale={viewer.locale}
        />
      ) : (
        <Empty
          view={view}
          kind={kind}
          searched={Boolean(q)}
          nothingYet={total === 0}
          wantList={view.id === "progress" && !q && total > 0 ? await hasWant(kind, stats.statuses.want) : false}
        />
      )}
    </div>
  )
}

/** Whether the want list has something (of this kind) to start; the status counts cover every kind. */
async function hasWant(kind: MediaKind | null, wantCount: number) {
  if (wantCount === 0) return false
  if (!kind) return true
  return (await actions.list.handler({ status: ["want"], kind: [kind], limit: 1 })).length > 0
}

function Empty({
  view,
  kind,
  searched,
  nothingYet,
  wantList,
}: {
  view: View
  kind: MediaKind | null
  searched: boolean
  nothingYet: boolean
  /** In progress is empty but the want list isn't: point there instead of Add. */
  wantList: boolean
}) {
  const what = kind ? mediaKindLabels[kind].many.toLowerCase() : "books or films"
  const text = nothingYet
    ? "Add what you're reading or watching now, or what you want to get to. Books fill in from Open Library, films from Wikidata and series from TVmaze."
    : searched
      ? "Nothing matches that search here. Try another view or clear the search."
      : view.id === "progress"
        ? wantList
          ? `No ${what} in progress. Start something from your want list.`
          : `No ${what} in progress. Add what you're ${!kind ? "reading or watching" : kind === "book" ? "reading" : "watching"} now.`
        :view.id === "want"
          ? `No ${what} on the want list yet.`
          : view.id === "done"
            ? `No finished ${what} yet.`
            : `No dropped ${what}. Good.`
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6">
      <h2 className="text-card-title">{nothingYet ? "Nothing on the list yet" : "Nothing here"}</h2>
      <p className="text-meta max-w-prose text-muted-foreground">{text}</p>
      {wantList && !searched ? (
        <Link
          href={href("want", kind, "")}
          transitionTypes={NAV_TAB}
          className={cn(buttonVariants({ variant: "outline" }), "max-md:h-11")}
        >
          <Hourglass />
          Open the want list
        </Link>
      ) : (
        (nothingYet || view.id === "want" || view.id === "progress") &&
        !searched && (
          <Link
            href={kind ? `/app/media/new?kind=${kind}` : "/app/media/new"}
            transitionTypes={NAV_FORWARD}
            className={cn(buttonVariants({ variant: "outline" }), "max-md:h-11")}
          >
            <Plus />
            Add {kind ? mediaKindLabels[kind].one.toLowerCase() : "a book or film"}
          </Link>
        )
      )}
    </section>
  )
}

function MediaSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-64" />
      <Skeleton className="h-11 w-full max-w-md" />
      <Skeleton className="h-11 w-full" />
      <div className="grid gap-3 md:grid-cols-2">
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
        <Skeleton className="h-28 rounded-xl" />
      </div>
    </div>
  )
}
