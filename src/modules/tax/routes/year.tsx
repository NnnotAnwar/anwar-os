import { cache, Suspense } from "react"
import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, CalendarDays, Download, FilePdf, ListChecks, Lock, NotebookPen, Scales, Wallet } from "@/components/icons"
import { FreshEachVisit } from "@/components/fresh-each-visit"
import { NAV_BACK, Page } from "@/components/motion"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { cn } from "@/lib/utils"
import { actions, remindersFor, viewerToday, yearMoney } from "../actions"
import { DeadlineList, Meter, Section } from "../components/bits"
import { Checklist } from "../components/checklist"
import { FilingPicker } from "../components/filing-picker"
import { MoneyPanel } from "../components/money-panel"
import { PathCard } from "../components/path-card"
import { ReminderPanel } from "../components/reminder-panel"
import { DeleteYearButton, StartYearButton, YearNotes } from "../components/year-controls"
import { formatDay } from "../lib/deadlines"
import { NOT_ADVICE } from "../lib/path"
import { MAX_YEAR, MIN_YEAR } from "../schema"

const yearOf = (raw: string) => {
  const year = Number(raw)
  return /^\d{4}$/.test(raw) && year >= MIN_YEAR && year <= MAX_YEAR ? year : null
}

const getYear = cache(async (year: number) => actions.getYear.handler({ year }))

export async function generateMetadata({ params }: PageProps<"/app/tax/[year]">): Promise<Metadata> {
  const year = yearOf((await params).year)
  return { title: year ? `Tax year ${year}` : "Not found" }
}

/** /app/tax/<year> */
export default function YearPage({ params }: PageProps<"/app/tax/[year]">) {
  return (
    <Page>
      <Suspense fallback={<YearSkeleton />}>
        {/* Each link visit starts from the saved year (Next keeps a left page alive:
            answers or notes changed since, e.g. through the assistant, would show as they were). */}
        <FreshEachVisit>
          <Year params={params} />
        </FreshEachVisit>
      </Suspense>
    </Page>
  )
}

async function Year({ params }: Pick<PageProps<"/app/tax/[year]">, "params">) {
  const year = yearOf((await params).year)
  if (!year) notFound()
  const [detail, today] = await Promise.all([getYear(year), viewerToday()])

  const back = (
    <Link href="/app/tax" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}>
      <ArrowLeft />
      Tax year
    </Link>
  )

  if (!detail) {
    return (
      <div className="mx-auto grid w-full max-w-2xl gap-4">
        <div className="flex min-h-9 items-center">{back}</div>
        <section className="glass grid justify-items-start gap-3 rounded-xl p-6">
          <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
            <Scales className="size-6" />
          </span>
          <h1 className="text-card-title">Tax year {year} isn&apos;t started yet</h1>
          <p className="text-meta text-muted-foreground">Start it to get the checklist, the questions and the deadlines (filed in {year + 1}).</p>
          <StartYearButton year={year} />
        </section>
      </div>
    )
  }

  const needed = detail.counts.total - detail.counts.notNeeded
  const settlementBy = formatDay(detail.deadlines.find((d) => d.id === "settlement")!.day)
  const main = detail.deadlines.find((d) => d.id === detail.main)!

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        {back}
        <div className="ml-auto flex items-center gap-1">
          <a href={`/app/tax/${year}/pdf`} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")} download>
            <Download />
            PDF
          </a>
          <DeleteYearButton year={year} />
        </div>
      </div>

      <header className="glass grid gap-3 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6">
        <p className="text-eyebrow text-text-accent">Income tax · filed in {year + 1}</p>
        <h1 className="text-greeting">Tax year {year}</h1>
        <div className="grid gap-1.5">
          <Meter value={detail.counts.ready} max={needed} label="Papers in hand" />
          <div className="text-caption flex flex-wrap justify-between gap-x-3 gap-y-1 text-muted-foreground">
            <span className="tabular-nums">
              {detail.counts.ready} of {needed} papers in hand
              {detail.counts.requested > 0 ? ` · ${detail.counts.requested} requested` : ""}
            </span>
            <a href="#deadlines" className="tabular-nums underline-offset-2 hover:underline">
              {main.label}: <span className="font-semibold text-foreground">{formatDay(main.day)}</span>
            </a>
          </div>
        </div>
        {detail.rulesNote && <p className="text-caption rounded-lg bg-warning-surface px-2 py-1.5 text-warning-text">{detail.rulesNote}</p>}
        <p className="text-caption flex items-start gap-1.5 text-muted-foreground">
          <Lock className="mt-0.5 size-3.5 shrink-0" />
          <span>{NOT_ADVICE}</span>
        </p>
      </header>

      <Section id="situation" title="Your situation" icon={Scales}>
        <PathCard key={detail.id} year={year} answers={detail.answers} settlementBy={settlementBy} />
      </Section>

      <Section id="deadlines" title="Deadlines" icon={CalendarDays}>
        <FilingPicker key={detail.filing} year={year} filing={detail.filing} />
        <DeadlineList deadlines={detail.deadlines} main={detail.main} today={today} />
        <p className="text-caption text-muted-foreground">
          Computed for {year}: a deadline on a weekend or public holiday moves to the next working day (§ 33(4) daňového řádu). Pay the tax by the
          same day.
        </p>
        <Suspense fallback={<Skeleton className="h-16 rounded-lg" />}>
          <Reminders year={year} />
        </Suspense>
      </Section>

      <Section id="papers" title="Papers" icon={ListChecks}>
        <Checklist year={year} items={detail.items} suggestions={detail.suggestions} addable={detail.addable} folderId={detail.folderId} />
      </Section>

      <Section id="budget" title="From Budget" icon={Wallet}>
        <Suspense fallback={<Skeleton className="h-40 rounded-lg" />}>
          <Money year={year} />
        </Suspense>
      </Section>

      <Section id="notes" title="Notes" icon={NotebookPen}>
        <YearNotes year={year} notes={detail.notes} />
      </Section>

      <section className="glass grid gap-3 rounded-xl p-4 md:flex md:items-center md:p-6" aria-label="Export">
        <p className="text-meta flex min-w-0 flex-1 items-start gap-3">
          <FilePdf className="size-6 shrink-0 text-text-accent" aria-hidden />
          <span>One PDF for an advisor: your answers, the deadlines, the papers with their files, and the totals from Budget.</span>
        </p>
        <div className="flex gap-2">
          <a href={`/app/tax/${year}/pdf?inline=1`} target="_blank" rel="noopener" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 md:h-9")}>
            Open
          </a>
          <a href={`/app/tax/${year}/pdf`} download className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
            <Download />
            Download
          </a>
        </div>
      </section>
    </article>
  )
}

async function Reminders({ year }: { year: number }) {
  const reminders = await remindersFor(year).catch((error) => {
    console.error("tax: reminders failed", error)
    return null
  })
  return reminders ? <ReminderPanel year={year} reminders={reminders} /> : null
}

async function Money({ year }: { year: number }) {
  const viewer = await requireViewer()
  const money = await yearMoney(year).catch((error) => {
    console.error("tax: budget summary failed", error)
    return undefined
  })
  if (money === undefined) return <p className="text-meta text-destructive">Budget couldn&apos;t be read just now. Reload to try again.</p>
  if (money === null) return <p className="text-meta text-muted-foreground">Budget isn&apos;t available.</p>
  return <MoneyPanel money={money} locale={viewer.locale} />
}

function YearSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4" aria-hidden>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-36 rounded-xl" />
      <Skeleton className="h-72 rounded-xl" />
      <Skeleton className="h-48 rounded-xl" />
    </div>
  )
}
