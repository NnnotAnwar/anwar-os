import { Wallet } from "@/components/icons"
import { formatMoney } from "@/modules/budget/lib/money"
import { formatShortDate } from "../lib/dates"
import type { TripBudget } from "../schema"
import { Meter, Section } from "./bits"

/**
 * Planned against spent. Spent = Budget transactions tagged with the trip's
 * tag (expenses minus refunds, transfers left out), in the Budget's base
 * currency at ČNB rates, as Budget itself converts.
 */
export function BudgetSection({ budget, locale }: { budget: TripBudget | null; locale: string }) {
  if (!budget) return null
  const money = (minor: number, currency = budget.currency) => formatMoney(minor, currency, locale)
  const left = budget.plannedMinor != null ? budget.plannedMinor - budget.spentMinor : null
  const over = left != null && left < 0
  const tone = over ? "bad" : budget.plannedMinor && budget.spentMinor > budget.plannedMinor * 0.9 ? "warn" : "accent"

  return (
    <Section id="budget" title="Budget" icon={Wallet}>
      <div className="grid gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="grid gap-0.5">
            <span className="text-caption text-muted-foreground">Spent</span>
            <span className="font-display text-2xl font-bold tracking-[-0.02em] tabular-nums">
              {budget.approximate && <span title="Converted at an older rate">≈ </span>}
              {money(budget.spentMinor)}
            </span>
          </p>
          {budget.plannedMinor != null && (
            <p className="grid gap-0.5 text-right">
              <span className="text-caption text-muted-foreground">Planned</span>
              <span className="text-body-strong tabular-nums">
                {money(budget.plannedMinor)}
                {budget.plannedOriginal && (
                  <span className="text-caption block font-normal text-muted-foreground">
                    {money(budget.plannedOriginal.minor, budget.plannedOriginal.currency)}
                  </span>
                )}
              </span>
            </p>
          )}
        </div>
        {budget.plannedMinor != null && budget.plannedMinor > 0 && (
          <>
            <Meter value={budget.spentMinor} max={budget.plannedMinor} tone={tone} label="Budget spent" />
            <p className={over ? "text-caption text-destructive" : "text-caption text-muted-foreground"}>
              {over ? `${money(-left!)} over the budget` : `${money(left!)} left`}
            </p>
          </>
        )}
      </div>

      {budget.unconverted.length > 0 && (
        <p className="text-caption rounded-lg bg-warning-surface px-2 py-1.5 text-warning-text">
          Not counted, no exchange rate: {budget.unconverted.map((u) => money(u.minor, u.currency)).join(", ")}.
        </p>
      )}

      {budget.recent.length > 0 ? (
        <div className="grid gap-1">
          <h3 className="text-eyebrow text-muted-foreground">Latest · {budget.count} in all</h3>
          <ul className="motion-list grid">
            {budget.recent.map((t) => (
              <li key={t.id} className="flex min-h-10 items-center gap-3 border-b border-hairline py-1.5 last:border-0">
                <span className="text-caption w-14 shrink-0 text-muted-foreground tabular-nums">{formatShortDate(t.occurredOn)}</span>
                <span className="grid min-w-0 flex-1">
                  <span className="text-body truncate">{t.note || t.categoryName || "Expense"}</span>
                  {t.note && t.categoryName && <span className="text-caption truncate text-muted-foreground">{t.categoryName}</span>}
                </span>
                <span className="text-body shrink-0 text-right tabular-nums">
                  {money(t.amountMinor, t.currency)}
                  {t.currency !== budget.currency && t.baseMinor != null && (
                    <span className="text-caption block text-muted-foreground">{money(t.baseMinor)}</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="text-caption text-muted-foreground">
        Expenses tagged <span className="font-mono text-foreground">#{budget.tag}</span> in Budget count here: add the tag in quick add or to the expense bot,
        e.g. “450 dinner #{budget.tag}”.
      </p>
    </Section>
  )
}
