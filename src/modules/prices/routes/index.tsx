import { Suspense, type ReactNode } from "react"
import { Lock, Tag } from "@/components/icons"
import { Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { AddWatchForm } from "../components/add-watch-form"
import { WatchRow } from "../components/watch-row"
import { OK_HOURS } from "../lib/watch"

/** /app/prices[?add=1] */
export default function PricesPage({ searchParams }: PageProps<"/app/prices">) {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl grid-cols-1 gap-4">
        <Suspense
          fallback={
            <SkeletonExit>
              <ListSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Prices searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Prices({ searchParams }: Pick<PageProps<"/app/prices">, "searchParams">) {
  const [params, { watches, max }] = await Promise.all([searchParams, actions.list.handler({ includeStopped: true, limit: 200 })])
  const active = watches.filter((w) => w.active)
  const stopped = watches.filter((w) => !w.active)
  const watching = active.filter((w) => w.status !== "unavailable")
  const manual = active.filter((w) => w.status === "unavailable")
  const empty = watches.length === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Shopping"
        title="Price watch"
        meta={active.length > 0 ? `${active.length}/${max}` : undefined}
        description={
          !empty ? `Checked every ${OK_HOURS[0]}–${OK_HOURS[1]} hours from each page's structured data. osbot tells you in Telegram when a price drops.` : undefined
        }
      />
      <AddWatchForm asked={params.add === "1"} autoFocus={empty} full={active.length >= max} />
      {empty ? (
        <Empty />
      ) : (
        <div className="grid grid-cols-1 gap-5">
          {watching.length > 0 && (
            <Section id="watching" title="Watching" count={watching.length}>
              <ul className="motion-list grid grid-cols-1 gap-2">
                {watching.map((w) => (
                  <WatchRow key={w.id} watch={w} />
                ))}
              </ul>
            </Section>
          )}
          {manual.length > 0 && (
            <Section id="manual" title="Price unavailable — check manually" count={manual.length} tone="warning">
              <p className="text-caption text-muted-foreground">
                These shops block automated requests or don&apos;t publish a machine-readable price. They&apos;re still tried now and then; open them to
                check by hand.
              </p>
              <ul className="motion-list grid grid-cols-1 gap-2">
                {manual.map((w) => (
                  <WatchRow key={w.id} watch={w} />
                ))}
              </ul>
            </Section>
          )}
          {stopped.length > 0 && (
            <details className="group grid gap-2">
              <summary className="text-eyebrow flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8">
                Stopped <span className="tabular-nums">{stopped.length}</span>
              </summary>
              <ul className="motion-list mt-2 grid gap-2">
                {stopped.map((w) => (
                  <WatchRow key={w.id} watch={w} />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

function Section({ id, title, count, children, tone }: { id: string; title: string; count: number; children: ReactNode; tone?: "warning" }) {
  return (
    <section className="grid grid-cols-1 gap-2" aria-labelledby={id}>
      <h2 id={id} className={cn("text-eyebrow flex items-baseline gap-2", tone === "warning" ? "text-warning-text" : "text-muted-foreground")}>
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <Tag className="size-6" />
      </span>
      <h2 className="text-card-title">Hear about it when the price drops</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Paste a product link from Datart or any other shop that lets bots in and publishes its price as structured data. Alza, IKEA and Allegro
        (with Mall and CZC) block automated requests. The price is checked a few times a day, with a chart of its history and the lowest it has been; osbot sends a Telegram message when it drops, falls below your
        price or is back in stock. From Telegram: send a link and tap 🏷 Watch price, or /watch &lt;link&gt; 7500.
      </p>
      <p className="text-caption text-muted-foreground">
        Polite by design: it says who it is, follows each shop&apos;s robots.txt and never works around a block. Those pages show “check
        manually” instead.
      </p>
      <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
        <Lock className="size-3.5" />
        Private: only you see them.
      </p>
    </section>
  )
}

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-56" />
      <Skeleton className="h-28 rounded-xl" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
