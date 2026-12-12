"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight } from "@/components/icons"
import { cn } from "@/lib/utils"
import { isMonth, shiftMonth } from "../lib/dates"
import type { MoneyFlowPeriod } from "../schema"
import { flowHref } from "./flow-href"

/** This month · Last month · This year, a month picker, and ‹ › to step the shown period. */
export function FlowPeriodSwitch({ period, current, details }: { period: MoneyFlowPeriod; current: string; details: boolean }) {
  const router = useRouter()
  const lastMonth = shiftMonth(current, -1)
  const thisYear = Number(current.slice(0, 4))
  const options = [
    { label: "This month", href: flowHref(null, details), active: period.kind === "month" && period.month === current },
    { label: "Last month", href: flowHref({ kind: "month", month: lastMonth }, details), active: period.kind === "month" && period.month === lastMonth },
    { label: "This year", href: flowHref({ kind: "year", year: thisYear }, details), active: period.kind === "year" && period.year === thisYear },
  ]
  const step = (by: number): MoneyFlowPeriod =>
    period.kind === "year" ? { kind: "year", year: period.year + by } : { kind: "month", month: shiftMonth(period.month, by) }
  const stepClass =
    "flex size-11 items-center justify-center rounded-lg md:size-9 text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4"
  const unit = period.kind === "year" ? "year" : "month"

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <nav aria-label="Period" className="-mx-1 overflow-x-auto px-1 [scrollbar-width:none]">
        <ul className="segmented">
          {options.map((o) => (
            <li key={o.label}>
              <Link
                href={o.href}
                scroll={false}
                aria-current={o.active ? "page" : undefined}
                className={cn(
                  "text-small flex h-8 items-center pointer-coarse:min-h-11 rounded-lg px-3 whitespace-nowrap text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                  o.active && "segment-active text-foreground",
                )}
              >
                {o.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex items-center gap-1">
        <Link href={flowHref(step(-1), details)} scroll={false} className={stepClass} aria-label={`Previous ${unit}`}>
          <ChevronLeft />
        </Link>
        {period.kind === "year" ? (
          <p className="text-heading min-w-20 text-center tabular-nums" aria-live="polite">
            {period.year}
          </p>
        ) : (
          <>
            <label className="sr-only" htmlFor="flow-month">
              Choose a month
            </label>
            <input
              id="flow-month"
              type="month"
              value={period.month}
              max={current}
              onChange={(e) => {
                if (isMonth(e.target.value)) router.push(flowHref({ kind: "month", month: e.target.value }, details), { scroll: false })
              }}
              className="text-small h-11 min-w-0 rounded-lg border border-field-border bg-field px-2.5 tabular-nums max-md:text-base outline-none focus-visible:border-accent-500 focus-visible:ring-3 focus-visible:ring-accent-500/20 md:h-8 dark:[color-scheme:dark]"
            />
          </>
        )}
        <Link href={flowHref(step(1), details)} scroll={false} className={stepClass} aria-label={`Next ${unit}`}>
          <ChevronRight />
        </Link>
      </div>
    </div>
  )
}
