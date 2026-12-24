import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import { Lock, Package, Plus } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { ParcelRow } from "../components/parcel-row"
import type { Parcel } from "../schema"

const views = [
  ["active", "On the way"],
  ["archive", "Archive"],
] as const
type View = (typeof views)[number][0]

const viewOf = (value: string | string[] | undefined): View => {
  const v = Array.isArray(value) ? value[0] : value
  return v === "archive" ? "archive" : "active"
}

/** /app/parcels[?view=active|archive] */
export default function ParcelsPage({ searchParams }: PageProps<"/app/parcels">) {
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
            <Parcels searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Parcels({ searchParams }: Pick<PageProps<"/app/parcels">, "searchParams">) {
  const view = viewOf((await searchParams).view)
  const { today, parcels } = await actions.list.handler({ includeArchived: true, limit: 300 })
  const active = parcels.filter((p) => !p.archivedAt)
  const archived = parcels.filter((p) => p.archivedAt).sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""))
  const ready = active.filter((p) => p.status === "ready_for_pickup").length
  const empty = parcels.length === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Life admin"
        title="Parcels"
        meta={active.length > 0 ? (ready > 0 ? `${ready} to pick up` : `${active.length}`) : undefined}
        description={!empty ? "What's on the way. osbot tells you in Telegram when a status changes." : undefined}
        actions={
          !empty ? (
            <Link href="/app/parcels/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              Track a parcel
            </Link>
          ) : undefined
        }
      />

      {empty ? (
        <Empty />
      ) : (
        <>
          <nav aria-label="Parcel views" className="-mx-1 overflow-x-auto px-1 pb-1">
            <ul className="segmented">
              {views.map(([key, label]) => (
                <li key={key}>
                  <Link
                    href={key === "active" ? "/app/parcels" : `/app/parcels?view=${key}`}
                    transitionTypes={NAV_TAB}
                    scroll={false}
                    aria-current={view === key ? "page" : undefined}
                    className={cn(
                      "text-small flex h-8 items-center gap-1.5 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11",
                      view === key && "segment-active text-foreground",
                    )}
                  >
                    {label}
                    <span className={cn("tabular-nums", view === key && "opacity-70")}>{key === "active" ? active.length : archived.length}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {view === "active" ? <ActiveView parcels={active} today={today} /> : <List parcels={archived} today={today} empty="Nothing archived yet. Picked-up parcels move here." />}
        </>
      )}
    </div>
  )
}

function Section({ id, title, count, children }: { id: string; title: string; count: number; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-2" aria-labelledby={id}>
      <h2 id={id} className="text-eyebrow flex items-baseline gap-2 text-muted-foreground">
        {title}
        <span className="tabular-nums">{count}</span>
      </h2>
      {children}
    </section>
  )
}

function List({ parcels, today, empty }: { parcels: Parcel[]; today: string; empty: string }) {
  if (!parcels.length) return <p className="text-meta text-muted-foreground">{empty}</p>
  return (
    <ul className="motion-list grid grid-cols-1 gap-2">
      {parcels.map((p) => (
        <ParcelRow key={p.id} parcel={p} today={today} />
      ))}
    </ul>
  )
}

function ActiveView({ parcels, today }: { parcels: Parcel[]; today: string }) {
  const ready = parcels.filter((p) => p.status === "ready_for_pickup")
  const rest = parcels.filter((p) => p.status !== "ready_for_pickup")
  if (!parcels.length) return <p className="text-meta text-muted-foreground">Nothing on the way. Add a tracking number, or send one to osbot.</p>
  return (
    <div className="grid grid-cols-1 gap-5">
      {ready.length > 0 && (
        <Section id="group-ready" title="Ready for pickup" count={ready.length}>
          <List parcels={ready} today={today} empty="" />
        </Section>
      )}
      {rest.length > 0 && (
        <Section id="group-coming" title="On the way" count={rest.length}>
          <List parcels={rest} today={today} empty="" />
        </Section>
      )}
    </div>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <Package className="size-6" />
      </span>
      <h2 className="text-card-title">Know where your parcels are</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Add a tracking number from Zásilkovna, Česká pošta, PPL, DPD, GLS or DHL. Where the carrier allows it, the status and pickup point update by
        themselves and osbot tells you in Telegram; otherwise you get the carrier&apos;s tracking link and mark it Arrived and Picked up yourself. You
        can also send osbot the number, or forward the shipping email or SMS.
      </p>
      <Link href="/app/parcels/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
        <Plus />
        Track a parcel
      </Link>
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
      <Skeleton className="h-9 w-56" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
