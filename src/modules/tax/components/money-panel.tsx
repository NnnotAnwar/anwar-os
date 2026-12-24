"use client"

import { useOptimistic, useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Check } from "@/components/icons"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { ruleById } from "../lib/rules"
import { deductionTags, totalsByRule, type Candidate, type Total, type YearMoney } from "../lib/summary"
import { setExcluded } from "../server-actions"

const shortFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
/** "31 Jan": the year is the page's. */
const shortDay = (day: string) => shortFormat.format(new Date(`${day}T00:00:00Z`))

/**
 * The year's money from Budget, read-only: money in by category, tag and
 * account, and the payments tagged #tax-… as candidate deductions, each
 * included unless the owner leaves it out (Budget itself is never changed).
 */
export function MoneyPanel({ money, locale }: { money: YearMoney; locale: string }) {
  const fmt = (minor: number, currency = money.currency) => formatMoney(minor, currency, locale)
  const [excluded, toggle] = useOptimistic(
    new Set(money.deductions.flatMap((g) => g.candidates.filter((c) => c.excluded).map((c) => c.id))),
    (set: Set<string>, change: { id: string; excluded: boolean }) => {
      const next = new Set(set)
      if (change.excluded) next.add(change.id)
      else next.delete(change.id)
      return next
    },
  )
  const [, start] = useTransition()

  function flip(c: Candidate) {
    const next = !excluded.has(c.id)
    start(async () => {
      toggle({ id: c.id, excluded: next })
      const result = await safeAction(() => setExcluded({ year: money.year, transactionId: c.id, excluded: next }))
      if (!result.ok) toast.error(result.error)
    })
  }

  const groups = money.deductions.map((g) => {
    let includedMinor = 0
    let includedCount = 0
    for (const c of g.candidates) {
      if (excluded.has(c.id) || c.paidMinor === null) continue
      includedMinor += c.paidMinor
      includedCount++
    }
    return { ...g, includedMinor, includedCount }
  })
  const retirement = totalsByRule({ ...money, deductions: groups }).retirement ?? 0

  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid grid-cols-1 gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="grid grid-cols-1 gap-0.5">
            <span className="text-caption text-muted-foreground">Money in, {money.year}</span>
            <span className="font-display text-2xl font-bold tracking-[-0.02em] tabular-nums">{fmt(money.income.totalMinor)}</span>
          </p>
          <span className="text-caption text-muted-foreground tabular-nums">{money.income.count} transactions</span>
        </div>
        <p className="text-caption text-muted-foreground">
          What you recorded in Budget, transfers between your accounts left out. The figure that counts for tax is on the employer&apos;s Potvrzení.
        </p>
        {money.income.totalMinor > 0 && (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Totals title="By category" totals={money.income.byCategory} fmt={fmt} />
            {money.income.byTag.length > 0 && <Totals title="By tag" totals={money.income.byTag} fmt={fmt} />}
          </div>
        )}
        {money.income.byAccount.length > 1 && (
          <details className="group">
            <summary className="text-caption flex min-h-11 cursor-pointer list-none items-center text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8">
              By account ({money.income.byAccount.length})
            </summary>
            <Totals title="" totals={money.income.byAccount} fmt={fmt} />
          </details>
        )}
        {money.unconverted.length > 0 && (
          <p className="text-caption rounded-lg bg-warning-surface px-2 py-1.5 text-warning-text">
            Not counted, no exchange rate: {money.unconverted.map((u) => fmt(u.minor, u.currency)).join(", ")}.
          </p>
        )}
        {money.truncated && (
          <p className="text-caption rounded-lg bg-warning-surface px-2 py-1.5 text-warning-text">Some months had more transactions than could be read: the totals may be short.</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3">
        <h3 className="text-body-strong">Candidate deductions</h3>
        {groups.length === 0 ? (
          <p className="text-meta text-muted-foreground">
            Nothing tagged yet. Tag payments in{" "}
            <Link href={`/app/budget/transactions?month=${money.year}-12`} className="text-text-accent underline-offset-2 hover:underline">
              Budget
            </Link>{" "}
            with {deductionTags.map((d) => `#${d.tag}`).join(", ")} and they show up here, totalled.
          </p>
        ) : (
          <ul className="motion-list grid grid-cols-1 gap-3">
            {groups.map((g) => {
              const rule = g.rule ? ruleById(g.rule) : null
              return (
                <li key={g.tag} className="grid grid-cols-1 gap-1.5 rounded-xl bg-field p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-body-strong">
                      {g.label} <span className="text-caption font-normal text-muted-foreground">#{g.tag}</span>
                    </span>
                    <span className="text-body-strong tabular-nums">{fmt(g.includedMinor)}</span>
                  </div>
                  {rule && <p className="text-caption text-muted-foreground">{rule.detail}</p>}
                  <ul className="motion-list grid grid-cols-1" aria-label={`${g.label} payments`}>
                    {g.candidates.map((c) => {
                      const on = !excluded.has(c.id)
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            role="checkbox"
                            aria-checked={on}
                            onClick={() => flip(c)}
                            className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-1 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
                          >
                            <span
                              aria-hidden
                              className={cn(
                                "flex size-5 shrink-0 items-center justify-center rounded border-2",
                                on ? "border-primary bg-primary text-primary-foreground" : "border-field-border",
                              )}
                            >
                              {on && <Check className="size-3" />}
                            </span>
                            <span className="text-caption w-12 shrink-0 text-muted-foreground tabular-nums">{shortDay(c.occurredOn)}</span>
                            <span className={cn("text-body min-w-0 flex-1 truncate", !on && "text-muted-foreground line-through")}>
                              {c.note || c.categoryName || "Payment"}
                            </span>
                            <span className={cn("text-body shrink-0 tabular-nums", !on && "text-muted-foreground")}>
                              {c.paidMinor === null ? fmt(-c.amountMinor, c.currency) : fmt(c.paidMinor)}
                            </span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </li>
              )
            })}
          </ul>
        )}
        {money.currency === "CZK" && retirement > 4_800_000 && (
          <p className="text-caption rounded-lg bg-warning-surface px-2 py-1.5 text-warning-text">
            Retirement products together come to {fmt(retirement)}: the deduction is capped at 48,000 CZK (check).
          </p>
        )}
        <p className="text-caption text-muted-foreground">Untick a payment to leave it out of the total and the PDF. Budget isn&apos;t changed.</p>
      </div>
    </div>
  )
}

function Totals({ title, totals, fmt }: { title: string; totals: Total[]; fmt: (minor: number) => string }) {
  return (
    <div className="grid grid-cols-1 gap-1">
      {title && <h4 className="text-eyebrow text-muted-foreground">{title}</h4>}
      <ul className="motion-list grid grid-cols-1">
        {totals.slice(0, 10).map((t) => (
          <li key={t.key} className="flex min-h-9 items-center gap-3 border-b border-hairline py-1 last:border-0">
            <span className="text-body min-w-0 flex-1 truncate">{t.label}</span>
            <span className="text-body shrink-0 tabular-nums">{fmt(t.minor)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
