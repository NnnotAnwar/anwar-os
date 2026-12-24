import Link from "next/link"
import { Suspense } from "react"
import { ChevronRight } from "@/components/icons"
import { requireMiniAppViewer } from "@/core/mini-app"
import { cn } from "@/lib/utils"
import { actions } from "@/modules/budget/actions"
import { CategoryDot } from "@/modules/budget/components/bits"
import { todayIn } from "@/modules/budget/lib/dates"
import { formatMoney } from "@/modules/budget/lib/money"
import { ensureSetup } from "@/modules/budget/routes/shell"
import { ListSkeleton } from "../_components/skeletons"
import { dayLabel, groupByDay } from "../_lib/mini-budget"

export const metadata = { title: "Recent · Budget" }

/** How many of the latest transactions the list shows. */
const RECENT = 30

/** The latest transactions by day; a tap opens one to edit or delete. */
export default function BudgetRecentPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={8} />}>
      <Body />
    </Suspense>
  )
}

async function Body() {
  const viewer = await requireMiniAppViewer("/tg/budget/recent")
  await ensureSetup()
  const today = todayIn(viewer.timezone)
  const rows = await actions.listTransactions.handler({ limit: RECENT })
  const locale = viewer.locale

  if (rows.length === 0) {
    return <p className="glass text-small rounded-xl p-4 text-muted-foreground">Nothing recorded yet. Add your first expense under Add.</p>
  }

  return (
    <div className="grid gap-4">
      {groupByDay(rows).map((group) => (
        <section key={group.day} aria-labelledby={`day-${group.day}`} className="grid gap-1.5">
          <h2 id={`day-${group.day}`} className="text-caption px-1 text-muted-foreground">
            {dayLabel(group.day, today, locale)}
          </h2>
          <ul className="motion-list glass divide-y divide-border/60 overflow-hidden rounded-xl">
            {group.rows.map((t) => {
              const transfer = Boolean(t.transferId)
              const title = transfer ? "Transfer" : (t.categoryName ?? "Uncategorised")
              return (
                <li key={t.id}>
                  <Link
                    href={`/tg/budget/t/${t.id}`}
                    className="flex min-h-14 items-center gap-3 px-4 py-2.5 outline-none focus-visible:bg-muted active:bg-muted"
                  >
                    <CategoryDot color={transfer ? null : t.categoryColor} />
                    <span className="grid min-w-0 flex-1">
                      <span className="text-small truncate">{title}</span>
                      {(t.note || t.accountName) && (
                        <span className="text-caption truncate text-muted-foreground">{t.note || t.accountName}</span>
                      )}
                    </span>
                    <span className={cn("text-small tabular-nums", t.amountMinor > 0 && !transfer && "text-text-accent")}>
                      {formatMoney(t.amountMinor, t.currency, locale, { signed: t.amountMinor > 0 })}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </Link>
                </li>
              )
            })}
          </ul>
        </section>
      ))}
    </div>
  )
}
