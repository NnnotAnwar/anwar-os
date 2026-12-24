import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import { Coins, Handshake, Lock, Plus } from "@/components/icons"
import { NAV_FORWARD, NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { LoanRow } from "../components/loan-row"
import { balanceSentence, sumByCurrency, sumLabel, type Balance } from "../lib/totals"
import { views, type LoanItem, type LoanView } from "../schema"

const viewLabels: Record<LoanView, string> = { lent: "Lent out", borrowed: "Borrowed", returned: "Returned" }

const viewOf = (value: string | string[] | undefined): LoanView => {
  const v = Array.isArray(value) ? value[0] : value
  return views.some((key) => key === v) ? (v as LoanView) : "lent"
}

/** /app/loans[?view=lent|borrowed|returned] */
export default function LoansPage({ searchParams }: PageProps<"/app/loans">) {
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
            <Loans searchParams={searchParams} />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Loans({ searchParams }: Pick<PageProps<"/app/loans">, "searchParams">) {
  const params = await searchParams
  const view = viewOf(params.view)
  const { loans, balances } = await actions.list.handler({ limit: 1000 })
  const byView: Record<LoanView, LoanItem[]> = {
    lent: loans.filter((l) => l.status === "out" && l.direction === "lent"),
    borrowed: loans.filter((l) => l.status === "out" && l.direction === "borrowed"),
    returned: loans.filter((l) => l.status !== "out"),
  }
  const open = byView.lent.length + byView.borrowed.length
  const overdue = loans.filter((l) => l.state.tone === "overdue").length
  const empty = loans.length === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Private"
        title="Lent & borrowed"
        meta={!empty ? (overdue > 0 ? `${overdue} overdue` : `${open} out`) : undefined}
        description={!empty ? "What's out and what you owe. osbot reminds you in Telegram when something should come back." : undefined}
        actions={
          !empty ? (
            <Link href="/app/loans/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              Lend or borrow
            </Link>
          ) : undefined
        }
      />

      {empty ? (
        <Empty />
      ) : (
        <>
          <nav aria-label="Lent & borrowed views" className="-mx-1 overflow-x-auto overflow-y-hidden px-1 pb-1">
            <ul className="segmented">
              {views.map((key) => (
                <li key={key}>
                  <Link
                    href={key === "lent" ? "/app/loans" : `/app/loans?view=${key}`}
                    transitionTypes={NAV_TAB}
                    scroll={false}
                    aria-current={view === key ? "page" : undefined}
                    className={cn(
                      "text-small flex h-8 items-center gap-1.5 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11",
                      view === key && "segment-active text-foreground",
                    )}
                  >
                    {viewLabels[key]}
                    {key !== "returned" && byView[key].length > 0 && <span className={cn("tabular-nums", view === key && "opacity-70")}>{byView[key].length}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {view !== "returned" && <Balances balances={balances} />}
          <ViewList view={view} loans={byView[view]} />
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

function Rows({ loans }: { loans: LoanItem[] }) {
  return (
    <ul className="motion-list grid grid-cols-1 gap-2">
      {loans.map((loan) => (
        <LoanRow key={loan.id} loan={loan} />
      ))}
    </ul>
  )
}

function ViewList({ view, loans }: { view: LoanView; loans: LoanItem[] }) {
  if (!loans.length) {
    const text =
      view === "lent" ? "Nothing lent out right now." : view === "borrowed" ? "You don't have anything of anyone's right now." : "Nothing returned yet."
    return <p className="text-meta text-muted-foreground">{text}</p>
  }
  if (view === "returned") {
    return (
      <Section id="loans-history" title="History" count={loans.length}>
        <Rows loans={loans} />
      </Section>
    )
  }
  const overdue = loans.filter((l) => l.state.tone === "overdue")
  const rest = loans.filter((l) => l.state.tone !== "overdue")
  const money = sumByCurrency(loans)
  return (
    <div className="grid grid-cols-1 gap-5">
      {overdue.length > 0 && (
        <Section id="loans-overdue" title="Overdue" count={overdue.length} tone="danger">
          <Rows loans={overdue} />
        </Section>
      )}
      {rest.length > 0 && (
        <Section id="loans-out" title={overdue.length ? "Still out" : view === "lent" ? "Out now" : "You have"} count={rest.length}>
          <Rows loans={rest} />
        </Section>
      )}
      {money.length > 0 && (
        <p className="text-caption text-muted-foreground tabular-nums">
          Money {view === "lent" ? "lent out" : "borrowed"}: {sumLabel(money)}
        </p>
      )}
    </div>
  )
}

/** "Petr owes you CZK 1,500", "You owe Anna CZK 500": open money, netted per person and currency. */
function Balances({ balances }: { balances: Balance[] }) {
  if (!balances.length) return null
  return (
    <section aria-labelledby="loans-balances" className="glass grid min-w-0 gap-2 rounded-xl p-4">
      <h2 id="loans-balances" className="text-small flex items-center gap-1.5 text-muted-foreground">
        <Coins className="size-4" />
        Money between you
      </h2>
      <ul className="motion-list grid gap-1">
        {balances.map((b) => (
          <li key={`${b.personId ?? b.name}|${b.currency}`} className="text-body flex items-center gap-2 tabular-nums">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", b.netMinor > 0 ? "bg-accent-500" : "bg-warning-text")} />
            {b.personId ? (
              <Link href={`/app/people/${b.personId}`} className="min-w-0 [overflow-wrap:anywhere] underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                {balanceSentence(b)}
              </Link>
            ) : (
              <span className="min-w-0 [overflow-wrap:anywhere]">{balanceSentence(b)}</span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <Handshake className="size-6" />
      </span>
      <h2 className="text-card-title">Remember who has your drill</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Note what you lend and what you borrow, things or money, and when it should come back. osbot reminds you in Telegram on the day, and you
        can add one from Telegram too: <span className="text-foreground">/lent Petr drill</span> or{" "}
        <span className="text-foreground">/borrowed Anna 500 czk</span>.
      </p>
      <Link href="/app/loans/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
        <Plus />
        Add the first one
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
      <Skeleton className="h-9 w-72" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
