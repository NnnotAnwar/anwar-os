import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import { Lock, Plus, ShieldCheck } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { ItemRow } from "../components/item-row"
import { WarrantySearch } from "../components/warranty-search"
import { ENDING_DAYS } from "../lib/status"
import type { WarrantyItem } from "../schema"

const tabs = [
  ["active", "Active"],
  ["expired", "Expired"],
] as const
type Tab = (typeof tabs)[number][0]

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

/** /app/warranties[?view=expired][&q=…][&find=1] */
export default function WarrantiesPage({ searchParams }: PageProps<"/app/warranties">) {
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
            <Warranties searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Warranties({ searchParams }: Pick<PageProps<"/app/warranties">, "searchParams">) {
  const params = await searchParams
  const tab: Tab = first(params.view) === "expired" ? "expired" : "active"
  const q = (first(params.q) ?? "").trim().slice(0, 100)
  const find = first(params.find) === "1"
  const [{ items }, found] = await Promise.all([
    actions.list.handler({ view: "all", limit: 500 }),
    q ? actions.list.handler({ query: q, view: "all", limit: 100 }) : Promise.resolve(null),
  ])
  const active = items.filter((i) => i.status.active)
  const expired = items.filter((i) => !i.status.active)
  const ending = active.filter((i) => i.status.tone === "ending").length
  const empty = items.length === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Life admin"
        title="Warranties"
        meta={!empty ? (ending > 0 ? `${ending} ending soon` : `${active.length} active`) : undefined}
        description={!empty ? "Purchases under warranty, with their receipts. osbot reminds you in Telegram 30 and 7 days before one ends." : undefined}
        actions={
          !empty ? (
            <Link href="/app/warranties/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              New warranty
            </Link>
          ) : undefined
        }
      />

      {empty ? (
        <Empty />
      ) : (
        <>
          <WarrantySearch initialQuery={q} autoFocus={find} />
          {found ? (
            <Results query={q} items={found.items} />
          ) : (
            <>
              <nav aria-label="Warranty views" className="-mx-1 overflow-x-auto px-1 pb-1">
                <ul className="segmented">
                  {tabs.map(([key, label]) => (
                    <li key={key}>
                      <Link
                        href={key === "active" ? "/app/warranties" : `/app/warranties?view=${key}`}
                        transitionTypes={NAV_TAB}
                        scroll={false}
                        aria-current={tab === key ? "page" : undefined}
                        className={cn(
                          "text-small flex h-8 items-center gap-1.5 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11",
                          tab === key && "segment-active text-foreground",
                        )}
                      >
                        {label}
                        <span className={cn("tabular-nums", tab === key && "opacity-70")}>{key === "active" ? active.length : expired.length}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </nav>
              {tab === "active" ? <ActiveView items={active} /> : <ExpiredView items={expired} />}
            </>
          )}
        </>
      )}
    </div>
  )
}

function Section({ id, title, count, children }: { id: string; title: string; count?: number; children: ReactNode }) {
  return (
    <section className="grid grid-cols-1 gap-2" aria-labelledby={id}>
      <h2 id={id} className="text-eyebrow flex items-baseline gap-2 text-muted-foreground">
        {title}
        {count !== undefined && <span className="tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

function List({ items, receiptLabel }: { items: WarrantyItem[]; receiptLabel?: boolean }) {
  return (
    <ul className="motion-list grid grid-cols-1 gap-2">
      {items.map((item) => (
        <ItemRow key={item.id} item={item} receiptLabel={receiptLabel} />
      ))}
    </ul>
  )
}

/** Soonest end first; the ones ending within 30 days (and open claims) on top. */
function ActiveView({ items }: { items: WarrantyItem[] }) {
  if (!items.length) return <p className="text-meta text-muted-foreground">Nothing under warranty right now.</p>
  const soon = items.filter((i) => i.status.tone === "ending" || i.status.tone === "claimed")
  const rest = items.filter((i) => !soon.includes(i))
  return (
    <div className="grid grid-cols-1 gap-5">
      {soon.length > 0 && (
        <Section id="group-soon" title={`Ending soon · next ${ENDING_DAYS} days, and open claims`} count={soon.length}>
          <List items={soon} />
        </Section>
      )}
      {rest.length > 0 && (
        <Section id="group-active" title="Under warranty" count={rest.length}>
          <List items={rest} />
        </Section>
      )}
    </div>
  )
}

function ExpiredView({ items }: { items: WarrantyItem[] }) {
  if (!items.length) return <p className="text-meta text-muted-foreground">Nothing has expired yet.</p>
  return <List items={items} />
}

function Results({ query, items }: { query: string; items: WarrantyItem[] }) {
  return (
    <Section id="results" title={items.length ? `Found for “${query}”` : `Nothing for “${query}”`} count={items.length || undefined}>
      {items.length ? (
        <List items={items} receiptLabel />
      ) : (
        <p className="text-meta text-muted-foreground">Try the shop, a word from the name or part of the serial number.</p>
      )}
    </Section>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <ShieldCheck className="size-6" />
      </span>
      <h2 className="text-card-title">Never hunt for a receipt again</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Add what you bought, where and when, with a photo of the receipt. The warranty runs 24 months by default (the Czech statutory period);
        osbot reminds you 30 and 7 days before it ends, and the receipt is one search away when something breaks.
      </p>
      <Link href="/app/warranties/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
        <Plus />
        Add your first purchase
      </Link>
      <p className="text-caption text-muted-foreground">Or send a receipt photo to the expense bot and tap 🛡 Add warranty after it&apos;s saved.</p>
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
      <Skeleton className="h-11 w-full md:h-9" />
      <Skeleton className="h-9 w-48" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
