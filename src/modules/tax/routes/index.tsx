import { Suspense } from "react"
import Link from "next/link"
import { CalendarDays, ChevronRightIcon, Lock, Scales } from "@/components/icons"
import { NAV_FORWARD, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { actions, viewerToday } from "../actions"
import { DeadlineList, daysFrom, Meter, Section, VerdictChip } from "../components/bits"
import { StartYearButton } from "../components/year-controls"
import { deadlinesFor, formatDay, suggestedYear } from "../lib/deadlines"
import { NOT_ADVICE } from "../lib/path"
import { RULES_CHECKED_ON, RULES_YEAR } from "../lib/rules"
import type { TaxYearSummary } from "../schema"

/** /app/tax: the tax years, and the deadlines of the year being prepared now. */
export default function TaxPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-2xl grid-cols-1 gap-4">
        <Suspense
          fallback={
            <SkeletonExit>
              <ListSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Years />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Years() {
  const today = await viewerToday()
  const years = await actions.listYears.handler({})
  const current = suggestedYear(today)
  const missing = [current, current - 1].filter((y) => !years.some((t) => t.year === y))

  return (
    <div className="grid grid-cols-1 gap-4">
      <PageHeader
        eyebrow="Life admin"
        title="Tax year"
        description="Collect the papers for the Czech income tax, see which way your year goes and when it's due, and hand an advisor one PDF."
        actions={years.length > 0 && missing.includes(current) ? <StartYearButton year={current} /> : undefined}
      />

      {years.length === 0 ? (
        <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
          <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
            <Scales className="size-6" />
          </span>
          <h2 className="text-card-title">Get {current} ready</h2>
          <p className="text-meta max-w-prose text-muted-foreground">
            A checklist of the usual papers (the Potvrzení from your employer, pension and insurance confirmations, donation receipts…), each with its
            scan from Files. A few questions tell you whether your employer&apos;s annual settlement may be enough or you probably need to file yourself.
          </p>
          <StartYearButton year={current} />
          <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
            <Lock className="size-3.5" />
            Private: only you see it. No birth or ID numbers are stored.
          </p>
        </section>
      ) : (
        <ul className="motion-list grid gap-2" aria-label="Tax years">
          {years.map((y) => (
            <YearRow key={y.id} year={y} today={today} />
          ))}
        </ul>
      )}

      {years.length > 0 && missing.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {missing
            .filter((y) => y !== current)
            .map((y) => (
              <StartYearButton key={y} year={y} variant="outline" />
            ))}
        </div>
      )}

      <Section id="deadlines" title={`Deadlines for ${current}`} icon={CalendarDays}>
        <DeadlineList deadlines={deadlinesFor(current)} main="" today={today} />
        <p className="text-caption text-muted-foreground">
          Computed: a deadline on a weekend or public holiday moves to the next working day. The tax is due the same day as the return.
        </p>
      </Section>

      <p className="text-caption text-muted-foreground">
        {NOT_ADVICE} Rules checked on {formatDay(RULES_CHECKED_ON)} for tax year {RULES_YEAR}.
      </p>
    </div>
  )
}

function YearRow({ year: y, today }: { year: TaxYearSummary; today: string }) {
  const needed = y.counts.total - y.counts.notNeeded
  return (
    <li>
      <Link
        href={`/app/tax/${y.year}`}
        transitionTypes={NAV_FORWARD}
        className="glass grid gap-2 rounded-xl p-4 outline-none hover:bg-track/40 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className="flex items-center gap-3">
          <span className="font-display text-2xl font-bold tracking-[-0.02em] tabular-nums">{y.year}</span>
          <VerdictChip kind={y.verdict} />
          <ChevronRightIcon className="ml-auto size-4 shrink-0 text-muted-foreground" aria-hidden />
        </div>
        <Meter value={y.counts.ready} max={needed} label={`Papers in hand for ${y.year}`} />
        <div className="text-caption flex flex-wrap justify-between gap-x-3 gap-y-1 text-muted-foreground">
          <span className="tabular-nums">
            {y.counts.ready} of {needed} papers in hand{y.counts.requested > 0 ? ` · ${y.counts.requested} requested` : ""}
          </span>
          <span className="tabular-nums">
            {y.main.label}: {formatDay(y.main.day)} ({daysFrom(today, y.main.day)})
          </span>
        </div>
      </Link>
    </li>
  )
}

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-56" />
      {[0, 1].map((i) => (
        <Skeleton key={i} className="h-24 rounded-xl" />
      ))}
      <Skeleton className="h-56 rounded-xl" />
    </div>
  )
}
