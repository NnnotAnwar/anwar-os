import { Suspense } from "react"
import { requireMiniAppViewer } from "@/core/mini-app"
import { cn } from "@/lib/utils"
import { actions } from "@/modules/budget/actions"
import { Bar, CategoryDot } from "@/modules/budget/components/bits"
import { approxMoney, leftOutText } from "@/modules/budget/components/fx-note"
import { formatMonth, monthOf, shiftMonth, todayIn } from "@/modules/budget/lib/dates"
import { limitBarClass } from "@/modules/budget/lib/limits"
import { formatMoney } from "@/modules/budget/lib/money"
import { ensureSetup } from "@/modules/budget/routes/shell"
import { ListSkeleton } from "../_components/skeletons"
import { compareMonths } from "../_lib/mini-budget"

export const metadata = { title: "Month · Budget" }

/** This month: spent against last month, income, spending per category, limits with what's left. */
export default function BudgetMonthPage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <Body />
    </Suspense>
  )
}

async function Body() {
  const viewer = await requireMiniAppViewer("/tg/budget/month")
  await ensureSetup()
  const locale = viewer.locale
  const month = monthOf(todayIn(viewer.timezone))
  const previousMonth = shiftMonth(month, -1)
  const [overview, previous, limits] = await Promise.all([
    actions.overview.handler({ month }),
    actions.overview.handler({ month: previousMonth }),
    actions.limits.handler({ month }),
  ])
  const base = overview.baseCurrency
  const money = (minor: number) => approxMoney(minor, base, locale, overview.fx)
  const prevName = formatMonth(previousMonth, locale).split(" ")[0]
  const change = compareMonths(overview.expenseMinor, previous.expenseMinor)
  const spending = overview.spending.filter((s) => s.amountMinor > 0)
  const top = spending[0]?.amountMinor ?? 0
  const leftOut = overview.otherCurrencies.length ? leftOutText(overview.otherCurrencies, locale) : null

  return (
    <div className="grid gap-4">
      <section aria-labelledby="month-total" className="glass grid gap-3 rounded-xl p-4">
        <h2 id="month-total" className="text-small text-muted-foreground">
          Spent in {formatMonth(month, locale)}
        </h2>
        <p className="font-display text-4xl font-bold tracking-[-0.02em] tabular-nums">{money(overview.expenseMinor)}</p>
        <p className="text-small text-muted-foreground">
          {previous.expenseMinor === 0 ? (
            <>Nothing spent in {prevName}.</>
          ) : change.trend === "more" ? (
            <>
              <span className="text-destructive tabular-nums">{formatMoney(change.diffMinor, base, locale)} more</span> than all of {prevName} (
              <span className="tabular-nums">{money(previous.expenseMinor)}</span>)
            </>
          ) : (
            <>
              <span className="tabular-nums">{Math.round((overview.expenseMinor / previous.expenseMinor) * 100)}%</span> of {prevName}&apos;s{" "}
              <span className="tabular-nums">{money(previous.expenseMinor)}</span> so far
            </>
          )}
        </p>
        <dl className="grid grid-cols-2 gap-3 border-t border-border/60 pt-3">
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Income</dt>
            <dd className="text-body-strong tabular-nums">{money(overview.incomeMinor)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Net</dt>
            <dd className={cn("text-body-strong tabular-nums", overview.netMinor > 0 && "text-text-accent")}>
              {approxMoney(overview.netMinor, base, locale, overview.fx, { signed: true })}
            </dd>
          </div>
        </dl>
        {leftOut && <p className="text-caption text-muted-foreground">{leftOut}</p>}
      </section>

      {limits.items.length > 0 && (
        <section aria-labelledby="limits-heading" className="glass grid gap-3 rounded-xl p-4">
          <h2 id="limits-heading" className="text-body-strong">
            Limits
          </h2>
          <ul className="motion-list grid gap-3">
            {limits.items.map((item) => (
              <li key={item.categoryId} className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <CategoryDot color={item.color} />
                  <span className="text-small min-w-0 flex-1 truncate">{item.name}</span>
                  <span
                    className={cn(
                      "text-small tabular-nums",
                      item.status === "over" ? "text-destructive" : item.status === "near" ? "text-warning-text" : "text-muted-foreground",
                    )}
                  >
                    {item.leftMinor >= 0
                      ? `${formatMoney(item.leftMinor, base, locale)} left`
                      : `${formatMoney(-item.leftMinor, base, locale)} over`}
                  </span>
                </div>
                <Bar
                  value={item.limitMinor > 0 ? item.spentMinor / item.limitMinor : 1}
                  className={limitBarClass(item.status)}
                />
                <p className="text-caption text-muted-foreground tabular-nums">
                  {formatMoney(item.spentMinor, base, locale)} of {formatMoney(item.limitMinor, base, locale)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="categories-heading" className="glass grid gap-3 rounded-xl p-4">
        <h2 id="categories-heading" className="text-body-strong">
          By category
        </h2>
        {spending.length === 0 ? (
          <p className="text-small text-muted-foreground">No spending yet this month.</p>
        ) : (
          <ul className="motion-list grid gap-3">
            {spending.map((s) => (
              <li key={s.id ?? "none"} className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <CategoryDot color={s.color} />
                  <span className="text-small min-w-0 flex-1 truncate">{s.name}</span>
                  <span className="text-small tabular-nums">{money(s.amountMinor)}</span>
                </div>
                <Bar value={top > 0 ? s.amountMinor / top : 0} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
