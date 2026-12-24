import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import { ArrowUpRight, Lock, Plus, Receipt, Stamp, Wrench } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { ItemRow } from "../components/item-row"
import { TemplatesList } from "../components/templates-list"
import { TimelineView } from "../components/timeline-view"
import { categoryLabels } from "../lib/categories"
import { formatShortDate } from "../lib/dates"
import { groupOf, groupLabels, needsAttention, SOON_DAYS, type Group } from "../lib/status"
import { timeline } from "../lib/timeline"
import { maintenanceCategories, type MaintenanceItem, type OtherSource } from "../schema"

const views = [
  ["due", "Due"],
  ["category", "By category"],
  ["timeline", "12 months"],
  ["templates", "Templates"],
] as const
type View = (typeof views)[number][0]

const viewOf = (value: string | string[] | undefined): View => {
  const v = Array.isArray(value) ? value[0] : value
  return views.some(([key]) => key === v) ? (v as View) : "due"
}

/** /app/maintenance[?view=due|category|timeline|templates] */
export default function MaintenancePage({ searchParams }: PageProps<"/app/maintenance">) {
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
            <Maintenance searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Maintenance({ searchParams }: Pick<PageProps<"/app/maintenance">, "searchParams">) {
  const params = await searchParams
  const view = viewOf(params.view)
  const [{ today, items }, others, templates] = await Promise.all([
    actions.list.handler({ includeDone: true, limit: 500 }),
    view === "due" ? actions.otherSources.handler({ days: SOON_DAYS }) : Promise.resolve([] as OtherSource[]),
    actions.templates.handler({}),
  ])
  const active = items.filter((i) => !i.completedOn)
  const attention = active.filter((i) => needsAttention(i.status)).length
  const empty = items.length === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Life admin"
        title="Maintenance"
        meta={active.length > 0 ? (attention > 0 ? `${attention} to do now` : `${active.length}`) : undefined}
        description={!empty ? "The recurring grown-up chores. osbot reminds you in Telegram before each one is due." : undefined}
        actions={
          !empty ? (
            <Link href="/app/maintenance/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              New chore
            </Link>
          ) : undefined
        }
      />

      {empty && view !== "templates" ? (
        <Empty templates={<TemplatesList templates={templates} />} />
      ) : (
        <>
          <nav aria-label="Maintenance views" className="-mx-1 overflow-x-auto px-1 pb-1">
            <ul className="segmented">
              {views.map(([key, label]) => (
                <li key={key}>
                  <Link
                    href={key === "due" ? "/app/maintenance" : `/app/maintenance?view=${key}`}
                    transitionTypes={NAV_TAB}
                    scroll={false}
                    aria-current={view === key ? "page" : undefined}
                    className={cn(
                      "text-small flex h-8 items-center gap-1.5 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11",
                      view === key && "segment-active text-foreground",
                    )}
                  >
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {view === "due" && <DueView items={items} others={others} />}
          {view === "category" && <CategoryView items={active} />}
          {view === "timeline" && (
            <TimelineView
              today={today}
              months={timeline(
                active.map((i) => ({ ...i, effectiveOn: i.status.effectiveOn })),
                today,
              )}
            />
          )}
          {view === "templates" && (
            <section className="grid gap-3" aria-labelledby="templates-title">
              <div className="grid gap-1">
                <h2 id="templates-title" className="text-card-title">
                  Starter templates
                </h2>
                <p className="text-meta text-muted-foreground">
                  Common Czech car and home chores, with the current rules in the notes. Nothing is added until you tap Add.
                </p>
              </div>
              <TemplatesList templates={templates} />
            </section>
          )}
        </>
      )}
    </div>
  )
}

function Section({ id, title, count, children, tone }: { id: string; title: string; count?: number; children: ReactNode; tone?: "danger" }) {
  return (
    <section className="grid grid-cols-1 gap-2" aria-labelledby={id}>
      <h2 id={id} className={cn("text-eyebrow flex items-baseline gap-2", tone === "danger" ? "text-destructive" : "text-muted-foreground")}>
        {title}
        {count !== undefined && <span className="tabular-nums">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

function DueView({ items, others }: { items: MaintenanceItem[]; others: OtherSource[] }) {
  const by: Record<Group, MaintenanceItem[]> = { overdue: [], soon: [], later: [], done: [] }
  for (const item of items) by[groupOf(item.status)].push(item)
  return (
    <div className="grid grid-cols-1 gap-5">
      {by.overdue.length > 0 && (
        <Section id="group-overdue" title={groupLabels.overdue} count={by.overdue.length} tone="danger">
          <ul className="motion-list grid grid-cols-1 gap-2">
            {by.overdue.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        </Section>
      )}
      <Section id="group-soon" title={`${groupLabels.soon} · next ${SOON_DAYS} days`} count={by.soon.length}>
        {by.soon.length > 0 ? (
          <ul className="motion-list grid grid-cols-1 gap-2">
            {by.soon.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        ) : (
          <p className="text-meta text-muted-foreground">Nothing due in the next {SOON_DAYS} days.</p>
        )}
        {others.length > 0 && <OtherSources others={others} />}
      </Section>
      {by.later.length > 0 && (
        <Section id="group-later" title={groupLabels.later} count={by.later.length}>
          <ul className="motion-list grid grid-cols-1 gap-2">
            {by.later.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        </Section>
      )}
      {by.done.length > 0 && (
        <details className="group grid gap-2">
          <summary className="text-eyebrow flex min-h-11 cursor-pointer list-none items-center gap-2 text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8">
            Finished one-offs <span className="tabular-nums">{by.done.length}</span>
          </summary>
          <ul className="motion-list mt-2 grid gap-2">
            {by.done.map((item) => (
              <ItemRow key={item.id} item={item} />
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

const sourceLabel: Record<OtherSource["source"], string> = { documents: "Documents", budget: "Budget" }

/** Read-only: what other modules have coming up, each linking to its own page. Nothing is copied here. */
function OtherSources({ others }: { others: OtherSource[] }) {
  return (
    <div className="grid gap-1.5 pt-1" aria-label="From other modules">
      <p className="text-caption text-muted-foreground">Also coming up elsewhere</p>
      <ul className="motion-list glass grid grid-cols-1 rounded-xl p-1.5">
        {others.map((o) => {
          const Icon = o.source === "documents" ? Stamp : Receipt
          return (
            <li key={`${o.source}:${o.id}`}>
              <Link
                href={o.href}
                className="text-meta flex min-h-11 items-center gap-2.5 rounded-lg px-2 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="w-12 shrink-0 whitespace-nowrap text-muted-foreground tabular-nums">{formatShortDate(o.day)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {o.title}
                  <span className="text-muted-foreground"> · {o.detail}</span>
                </span>
                <span className="text-caption shrink-0 rounded-md bg-track px-1.5 py-0.5 text-muted-foreground">{sourceLabel[o.source]}</span>
                <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function CategoryView({ items }: { items: MaintenanceItem[] }) {
  const used = maintenanceCategories.filter((c) => items.some((i) => i.category === c))
  if (!used.length) return <p className="text-meta text-muted-foreground">Nothing scheduled.</p>
  return (
    <div className="grid grid-cols-1 gap-5">
      {used.map((category) => {
        const list = items.filter((i) => i.category === category)
        return (
          <Section key={category} id={`category-${category}`} title={categoryLabels[category]} count={list.length}>
            <ul className="motion-list grid grid-cols-1 gap-2">
              {list.map((item) => (
                <ItemRow key={item.id} item={item} showCategory={false} />
              ))}
            </ul>
          </Section>
        )
      })}
    </div>
  )
}

function Empty({ templates }: { templates: ReactNode }) {
  return (
    <div className="grid gap-4">
      <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
        <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
          <Wrench className="size-6" />
        </span>
        <h2 className="text-card-title">Keep the grown-up chores on schedule</h2>
        <p className="text-meta max-w-prose text-muted-foreground">
          Car insurance, STK, the boiler service, the tax return: add when each is due and how often it repeats. Tap Done and the next date
          moves on by itself; osbot reminds you in Telegram before each one.
        </p>
        <Link href="/app/maintenance/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
          <Plus />
          Add your first chore
        </Link>
        <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
          <Lock className="size-3.5" />
          Private: only you see them.
        </p>
      </section>
      <section className="grid gap-3" aria-labelledby="templates-title">
        <div className="grid gap-1">
          <h2 id="templates-title" className="text-card-title">
            Or start from a template
          </h2>
          <p className="text-meta text-muted-foreground">Suggestions only: nothing is added until you tap Add.</p>
        </div>
        {templates}
      </section>
    </div>
  )
}

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-56" />
      <Skeleton className="h-9 w-72" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
