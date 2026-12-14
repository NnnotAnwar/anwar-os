"use client"

import { useId, useMemo, useState, useSyncExternalStore } from "react"
import { Check, Minus, Plus } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { fromDayNumber, holidaysIn, isWeekend, toDayNumber, workingDaysInYear } from "../lib/czech-holidays"
import { formatNumber } from "../lib/format"
import {
  defaultPlannerYear,
  findBridges,
  formatDay,
  formatRange,
  MAX_LEAVE,
  planYear,
  type Bridge,
} from "../lib/vacation"
import { ResultPanel, SectionLabel } from "./fields"
import { CalendarLegend, monthAnchor, VacationCalendar } from "./vacation-calendar"

const DEFAULT_DAYS = 5
const FIRST_SHOWN = 6

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`)
const vacationDays = (n: number) => (n === 1 ? "1 vacation day" : `${n} vacation days`)
const keyOf = (b: Bridge) => `${b.from}_${b.to}`

const pad = (n: number) => String(n).padStart(2, "0")
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
const noSubscribe = () => () => {}

/**
 * Today on the device, or null while prerendering and hydrating: the page is
 * static, so the server can't know the visitor's date, and rendering one would
 * mismatch. The client snapshot takes over right after hydration.
 */
function useToday(): string | null {
  return useSyncExternalStore(noSubscribe, localToday, () => null)
}

export function VacationPlanner() {
  const today = useToday()
  if (!today) return <div aria-hidden className="min-h-[60vh]" />
  return <Planner today={today} />
}

function Planner({ today }: { today: string }) {
  const uid = useId()
  const thisYear = Number(today.slice(0, 4))
  const years = [thisYear, thisYear + 1, thisYear + 2]
  const [yearPick, setYearPick] = useState<number | null>(null)
  const [daysText, setDaysText] = useState(String(DEFAULT_DAYS))
  const [upcomingOnly, setUpcomingOnly] = useState(true)
  const [showAll, setShowAll] = useState(false)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)

  const year = yearPick ?? defaultPlannerYear(today)
  const typed = Number(daysText.trim())
  const daysValid = daysText.trim() !== "" && Number.isInteger(typed) && typed >= 0 && typed <= MAX_LEAVE
  const budget = daysValid ? typed : 0
  const after = upcomingOnly && year === thisYear ? today : undefined

  const suggestions = useMemo(() => findBridges(year, { maxLeave: budget, after }), [year, budget, after])
  const plan = useMemo(() => planYear(year, budget, { after }), [year, budget, after])
  const planKeys = new Set(plan.bridges.map(keyOf))
  const selected =
    selectedKey === null
      ? null
      : (suggestions.find((b) => keyOf(b) === selectedKey) ?? plan.bridges.find((b) => keyOf(b) === selectedKey) ?? null)

  const shown = selected ? [selected] : plan.bridges
  const leave = new Set(shown.flatMap((b) => b.leave))
  const off = new Set(shown.flatMap((b) => breakDays(b)))

  const setDays = (n: number) => setDaysText(String(Math.max(0, Math.min(MAX_LEAVE, n))))

  function select(b: Bridge) {
    const key = keyOf(b)
    if (key === selectedKey) {
      setSelectedKey(null)
      return
    }
    setSelectedKey(key)
    const month = Number(b.from.slice(5, 7))
    const el = document.getElementById(monthAnchor(uid, month))
    if (!el) return
    const box = el.getBoundingClientRect()
    if (box.top >= 0 && box.bottom <= window.innerHeight) return
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" })
  }

  const visible = showAll ? suggestions : suggestions.slice(0, FIRST_SHOWN)

  return (
    <div className="grid min-w-0 gap-6">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)] lg:items-start">
        {/* Settings: compact, one row on a phone. */}
        <div className="grid min-w-0 content-start gap-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-4">
            <fieldset className="grid gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Year</legend>
              <div className="segmented" role="radiogroup" aria-label="Year">
                {years.map((y) => (
                  <button
                    key={y}
                    type="button"
                    role="radio"
                    aria-checked={year === y}
                    onClick={() => {
                      setYearPick(y)
                      setSelectedKey(null)
                    }}
                    className={cn(
                      "text-small flex h-8 items-center rounded-lg px-2.5 text-muted-foreground tabular outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11 max-md:px-3",
                      year === y && "segment-active text-foreground",
                    )}
                  >
                    {y}
                  </button>
                ))}
              </div>
            </fieldset>
            <DaysStepper
              id={`${uid}-days`}
              value={daysText}
              onChange={setDaysText}
              onStep={(delta) => setDays((daysValid ? typed : DEFAULT_DAYS) + delta)}
              invalid={!daysValid}
            />
          </div>
          <p id={`${uid}-days-hint`} className={cn("text-xs", daysValid ? "text-muted-foreground" : "text-destructive")}>
            {daysValid
              ? "Czech law gives at least 20 days (4 weeks) a year; many employers give 25. One suggestion uses up to this many."
              : `Use a whole number from 0 to ${MAX_LEAVE}.`}
          </p>
          {year === thisYear && (
            <Toggle
              checked={upcomingOnly}
              onChange={setUpcomingOnly}
              label="Only breaks after today"
              description="Hide the ones that have started or passed."
            />
          )}
        </div>

        <ResultPanel label="Suggestions" className="min-w-0">
          {!daysValid ? (
            <p className="text-sm text-muted-foreground">Enter how many vacation days you have.</p>
          ) : budget === 0 ? (
            <p className="text-sm text-muted-foreground">With 0 vacation days there&apos;s nothing to bridge. Add a few.</p>
          ) : suggestions.length === 0 ? (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">
                No holiday bridges left in {year}
                {after ? " after today" : ""}.
              </p>
              {year < years[years.length - 1]! && (
                <button
                  type="button"
                  onClick={() => setYearPick(year + 1)}
                  className="w-fit rounded-md text-sm text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11"
                >
                  Plan {year + 1} instead
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid gap-1" aria-live="polite">
                <SectionLabel>Best plan for {vacationDays(budget)}</SectionLabel>
                <p className="text-2xl font-semibold tracking-tight tabular">
                  {plan.daysOff} days off
                  <span className="ml-2 text-meta font-normal text-muted-foreground">
                    in {plan.bridges.length} {plan.bridges.length === 1 ? "break" : "breaks"}, using {vacationDays(plan.leaveUsed)}
                  </span>
                </p>
              </div>

              <section className="grid gap-3" aria-labelledby={`${uid}-ranked`}>
                <SectionLabel id={`${uid}-ranked`}>Best bridges, most days off per vacation day</SectionLabel>
                <ol className="grid gap-2.5">
                  {visible.map((b) => (
                    <li key={keyOf(b)}>
                      <BridgeCard
                        bridge={b}
                        year={year}
                        inPlan={planKeys.has(keyOf(b))}
                        selected={selected !== null && keyOf(selected) === keyOf(b)}
                        onSelect={() => select(b)}
                      />
                    </li>
                  ))}
                </ol>
                {suggestions.length > FIRST_SHOWN && (
                  <button
                    type="button"
                    onClick={() => setShowAll(!showAll)}
                    className="flex min-h-11 w-fit items-center rounded-md text-sm text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                  >
                    {showAll ? "Show fewer" : `Show all ${suggestions.length}`}
                  </button>
                )}
              </section>

              <section className="grid gap-3" aria-labelledby={`${uid}-plan`}>
                <SectionLabel id={`${uid}-plan`}>The plan, in date order</SectionLabel>
                <ul className="divide-y border-y">
                  {plan.bridges.map((b) => {
                    const isSelected = selected !== null && keyOf(selected) === keyOf(b)
                    return (
                      <li key={keyOf(b)}>
                        <button
                          type="button"
                          onClick={() => select(b)}
                          aria-pressed={isSelected}
                          className={cn(
                            "-mx-2 grid w-[calc(100%+1rem)] grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 rounded-md px-2 py-2.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11",
                            isSelected && "bg-accent-500/10",
                          )}
                        >
                          <span className="min-w-0">
                            <span className="block text-sm">
                              Take {formatRange(b.from, b.to, { year })}
                            </span>
                            <span className="block text-caption text-muted-foreground">
                              Off {formatRange(b.start, b.end, { year })}
                            </span>
                          </span>
                          <span className="text-right text-sm tabular">
                            {days(b.leaveDays)} → <strong className="font-semibold">{b.daysOff} off</strong>
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                <p className="text-xs text-muted-foreground">
                  The combination of breaks that don&apos;t overlap with the most days off in total.
                  {plan.leftover > 0 &&
                    ` ${days(plan.leftover)} left over: no bridge fits them. A plain Monday–Friday week gives 9 days off for 5.`}
                </p>
              </section>
            </>
          )}
        </ResultPanel>
      </div>

      <HolidayList year={year} today={today} />

      <section className="grid min-w-0 gap-4 glass rounded-xl p-4 sm:p-6" aria-labelledby={`${uid}-calendar`}>
        <div className="grid gap-2">
          <h2 id={`${uid}-calendar`} className="text-heading">
            {year} at a glance
          </h2>
          <p className="text-meta text-muted-foreground" aria-live="polite">
            {selected ? (
              <>
                Showing: take {days(selected.leaveDays)}, {selected.daysOff} days off{" "}
                {formatRange(selected.start, selected.end, { year, weekday: false })}.{" "}
                <button
                  type="button"
                  onClick={() => setSelectedKey(null)}
                  className="inline-flex min-h-11 items-center rounded-md text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0"
                >
                  Show the whole plan
                </button>
              </>
            ) : plan.bridges.length > 0 ? (
              "Showing the best plan. Tap a suggestion to see it here instead."
            ) : (
              "Public holidays and weekends."
            )}
          </p>
          <CalendarLegend showBreak={off.size > 0} />
        </div>
        <VacationCalendar
          year={year}
          leave={leave}
          off={off}
          today={today}
          dimUntil={after}
          anchorPrefix={uid}
        />
      </section>
    </div>
  )
}

function breakDays(b: Bridge): string[] {
  const start = toDayNumber(b.start)
  const end = toDayNumber(b.end)
  const out: string[] = []
  for (let n = start; n <= end; n++) out.push(fromDayNumber(n))
  return out
}

function DaysStepper({
  id,
  value,
  onChange,
  onStep,
  invalid,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  onStep: (delta: number) => void
  invalid: boolean
}) {
  const step =
    "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:size-11"
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Vacation days
      </label>
      <div className="flex items-center gap-0.5 rounded-xl bg-track p-[3px]">
        <button type="button" className={step} onClick={() => onStep(-1)} aria-label="One day fewer">
          <Minus className="size-4" aria-hidden />
        </button>
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
          aria-invalid={invalid || undefined}
          aria-describedby={`${id}-hint`}
          className="h-8 w-12 px-1 text-center tabular max-md:h-11 max-md:text-base md:text-sm"
        />
        <button type="button" className={step} onClick={() => onStep(1)} aria-label="One day more">
          <Plus className="size-4" aria-hidden />
        </button>
      </div>
    </div>
  )
}

function BridgeCard({
  bridge: b,
  year,
  inPlan,
  selected,
  onSelect,
}: {
  bridge: Bridge
  year: number
  inPlan: boolean
  selected: boolean
  onSelect: () => void
}) {
  const names = [...new Set(b.holidays.map((h) => h.short))]
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "grid w-full gap-1.5 rounded-xl border bg-field p-3.5 text-left shadow-(--shadow-chip) outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 motion-reduce:transition-none",
        selected ? "border-text-accent bg-accent-500/10" : "border-transparent hover:border-field-border",
      )}
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="tabular">
          <span className="text-xl font-semibold tracking-tight">{b.daysOff} days off</span>{" "}
          <span className="text-meta text-muted-foreground">for {vacationDays(b.leaveDays)}</span>
        </span>
        <span className="text-caption text-muted-foreground tabular">
          {formatNumber(b.efficiency, 1)} days off per vacation day
        </span>
      </span>
      <span className="grid gap-0.5 text-meta tabular">
        <span>
          <span className="text-muted-foreground">Take </span>
          {formatRange(b.from, b.to, { year })}
        </span>
        <span>
          <span className="text-muted-foreground">Off </span>
          {formatRange(b.start, b.end, { year })}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground">
        <span>{names.join(", ")}</span>
        {inPlan && <span className="rounded-full bg-secondary px-2 py-0.5 text-secondary-foreground">In the plan</span>}
        <span className={cn("ml-auto inline-flex items-center gap-1", selected && "text-text-accent")}>
          {selected && <Check className="size-3" aria-hidden />}
          {selected ? "On the calendar" : "Show on calendar"}
        </span>
      </span>
    </button>
  )
}

function HolidayList({ year, today }: { year: number; today: string }) {
  const holidays = holidaysIn(year)
  const onWeekend = holidays.filter((h) => isWeekend(h.date)).length
  return (
    <section className="grid min-w-0 gap-3 glass rounded-xl p-4 sm:p-6" aria-labelledby="vacation-holidays">
      <div className="grid gap-1">
        <h2 id="vacation-holidays" className="text-heading">
          Public holidays in {year}
        </h2>
        <p className="text-meta text-muted-foreground tabular">
          {workingDaysInYear(year)} working days. {holidays.length - onWeekend} of {holidays.length} holidays fall on a
          weekday{onWeekend > 0 ? `; ${onWeekend} on a weekend, and Czechia gives no day in lieu` : ""}.
        </p>
      </div>
      <ul className="grid gap-x-8 sm:grid-cols-2">
        {holidays.map((h) => {
          const weekend = isWeekend(h.date)
          return (
            <li
              key={h.key}
              className={cn(
                "grid grid-cols-[5.5rem_minmax(0,1fr)] items-baseline gap-x-3 border-b py-2.5",
                h.date < today && "opacity-60",
              )}
            >
              <span className="text-meta tabular">{formatDay(h.date)}</span>
              <span className="min-w-0">
                <span className="block text-sm">
                  {h.name}
                  {weekend && (
                    <span className="ml-2 inline-block rounded-full bg-warning-surface px-2 py-0.5 align-middle text-caption text-warning-text">
                      Weekend
                    </span>
                  )}
                </span>
                <span lang="cs" className="block text-caption text-muted-foreground">
                  {h.nameCs}
                </span>
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
