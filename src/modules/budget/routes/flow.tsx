import { Suspense, type ReactNode } from "react"
import Link from "next/link"
import { NAV_FORWARD, Reveal, SkeletonExit } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { approxMoney, FxNoteLine, leftOutText } from "../components/fx-note"
import { flowHref } from "../components/flow-href"
import { FlowPeriodSwitch } from "../components/flow-period"
import { MoneyFlowChart, MoneyFlowTable } from "../components/money-flow"
import { formatMonth, monthOf, todayIn } from "../lib/dates"
import type { MoneyFlowPeriod } from "../schema"
import { BudgetPage, ensureSetup, monthParam, one } from "./shell"

type Props = PageProps<"/app/budget/flow">

export default function MoneyFlowPage({ searchParams }: Props) {
  return (
    <BudgetPage title="Money flow" description="Where the money came from and where it went: income on the left, spending and savings on the right.">
      <Suspense fallback={<FlowSkeleton />}>
        <Reveal>
          <Body searchParams={searchParams} />
        </Reveal>
      </Suspense>
    </BudgetPage>
  )
}

function yearParam(value: string | string[] | undefined) {
  const y = Number(one(value))
  return Number.isInteger(y) && y >= 1970 && y <= 2200 ? y : null
}

async function Body({ searchParams }: Pick<Props, "searchParams">) {
  const params = await searchParams
  const viewer = await requireViewer()
  await ensureSetup()
  const current = monthOf(todayIn(viewer.timezone))
  const year = yearParam(params.year)
  const period: MoneyFlowPeriod = year !== null ? { kind: "year", year } : { kind: "month", month: monthParam(params.month, current) }
  const details = one(params.details) !== "0"
  const flow = await actions.moneyFlow.handler(period.kind === "year" ? { year: period.year, details } : { month: period.month, details })
  const locale = viewer.locale
  const title = period.kind === "year" ? String(period.year) : formatMonth(period.month, locale)
  const money = (minor: number, opts?: { signed?: boolean }) => approxMoney(minor, flow.baseCurrency, locale, flow.fx, opts)
  const isEmpty = flow.nodes.length === 0
  const incomeOnly = !isEmpty && flow.expenseMinor === 0

  return (
    <div className="grid grid-cols-1 gap-4">
      <FlowPeriodSwitch period={period} current={current} details={details} />

      <figure aria-labelledby="flow-title" className="glass grid min-w-0 gap-3 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-5">
        <figcaption className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="flow-title" className="text-card-title">
            {title}
          </h2>
          {!isEmpty && (
            <p className="text-meta flex flex-wrap gap-x-3 text-muted-foreground tabular-nums">
              <span>
                In <span className="text-foreground">{money(flow.incomeMinor)}</span>
              </span>
              <span>
                Out <span className="text-foreground">{money(flow.expenseMinor)}</span>
              </span>
              <span>
                {flow.netMinor >= 0 ? "Saved" : "From savings"}{" "}
                <span className={cn("text-foreground", flow.netMinor > 0 && "text-text-accent")}>{money(Math.abs(flow.netMinor))}</span>
              </span>
            </p>
          )}
        </figcaption>

        {isEmpty ? (
          <EmptyState title="Nothing moved yet" period={title}>
            No income or spending is recorded for {title}. Transfers between your own accounts don&apos;t count.
          </EmptyState>
        ) : incomeOnly ? (
          <EmptyState title="Only income" period={title}>
            {money(flow.incomeMinor)} came in and nothing went out, so there is no flow to draw yet. It appears once money is spent.
          </EmptyState>
        ) : (
          <MoneyFlowChart flow={flow} locale={locale} title={title} />
        )}

        {!isEmpty && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="grid gap-0.5">
              <FxNoteLine note={flow.fx} today={flow.today} locale={locale} unavailableText={null} />
              {flow.unconverted.length > 0 && <p className="text-caption text-muted-foreground tabular-nums">{leftOutText(flow.unconverted, locale)}</p>}
            </div>
            {!incomeOnly && (
              <Link
                href={flowHref(period, !details)}
                scroll={false}
                className="text-caption relative touch-target rounded text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {details ? "Hide subcategories" : "Show subcategories"}
              </Link>
            )}
          </div>
        )}
      </figure>

      {!isEmpty && (
        <details className="glass group rounded-xl">
          <summary className="text-body-strong flex min-h-11 cursor-pointer items-center px-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Show as a table
          </summary>
          <div className="px-2 pb-3">
            <MoneyFlowTable flow={flow} locale={locale} month={period.kind === "month" ? period.month : null} />
          </div>
        </details>
      )}
    </div>
  )
}

function EmptyState({ title, period, children }: { title: string; period: string; children: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-2 rounded-lg border border-dashed border-hairline p-6">
      <p className="text-body-strong">{title}</p>
      <p className="text-meta max-w-prose text-muted-foreground">{children}</p>
      <Link
        href="/app/budget/transactions?new=1"
        transitionTypes={NAV_FORWARD}
        className="text-caption relative touch-target rounded text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        aria-label={`Add a transaction (${period})`}
      >
        Add a transaction
      </Link>
    </div>
  )
}

function FlowSkeleton() {
  return (
    <SkeletonExit>
      <div className="grid grid-cols-1 gap-4" aria-hidden>
        <Skeleton className="h-9 w-80" />
        <Skeleton className="h-[26rem] rounded-xl" />
        <Skeleton className="h-11 rounded-xl" />
      </div>
    </SkeletonExit>
  )
}
