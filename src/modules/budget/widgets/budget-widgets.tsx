import Link from "next/link"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { Bar } from "../components/bits"
import { approxMoney } from "../components/fx-note"

const CELL = "flex min-w-0 items-baseline justify-between gap-3 @xs:grid @xs:justify-start @xs:gap-0.5"
const LABEL = "text-eyebrow text-muted-foreground"
const AMOUNT = "text-metric whitespace-nowrap tabular-nums"

/** Today: this month's spending against income, in the base currency. */
export async function ThisMonth({ ctx }: { ctx: { locale: string } }) {
  const o = await actions.overview.handler({})
  if (o.transactionCount === 0) {
    return (
      <p className="text-meta text-muted-foreground">
        Nothing recorded this month.{" "}
        <Link href="/app/budget/transactions?new=1" className="text-text-accent underline-offset-4 hover:underline">
          Add a transaction
        </Link>
      </p>
    )
  }
  const money = (m: number, signed = false) => approxMoney(m, o.baseCurrency, ctx.locale, o.fx, { signed })
  const over = o.expenseMinor > o.incomeMinor
  const top = o.spending[0]
  return (
    // Three columns when the widget is wide enough for three amounts side by
    // side; in a narrow column (Today on a tablet) one row each: label left,
    // amount right, so the amounts never run into each other.
    <div className="@container grid gap-3">
      <dl className="grid gap-1.5 @xs:grid-cols-3 @xs:gap-3">
        <div className={CELL}>
          <dt className={LABEL}>Spent</dt>
          <dd className={AMOUNT}>{money(o.expenseMinor)}</dd>
        </div>
        <div className={CELL}>
          <dt className={LABEL}>Income</dt>
          <dd className={AMOUNT}>{money(o.incomeMinor)}</dd>
        </div>
        <div className={CELL}>
          <dt className={LABEL}>Net</dt>
          <dd className={cn(AMOUNT, o.netMinor > 0 && "text-text-accent")}>{money(o.netMinor, true)}</dd>
        </div>
      </dl>
      {o.incomeMinor > 0 && <Bar value={o.expenseMinor / o.incomeMinor} className={over ? "bg-destructive" : undefined} />}
      <p className="text-caption text-muted-foreground tabular-nums">
        {o.incomeMinor > 0
          ? `${Math.round((o.expenseMinor / o.incomeMinor) * 100)} % of income spent${o.savingsRate !== null && !over ? ` · ${o.savingsRate} % saved` : ""}`
          : "No income recorded yet"}
        {top && ` · most on ${top.name}`}
      </p>
    </div>
  )
}
