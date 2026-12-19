import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { OpenFullApp } from "@/components/telegram/mini-app-frame"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/budget/actions"
import { formatDay } from "@/modules/budget/lib/dates"
import { formatMoney } from "@/modules/budget/lib/money"
import { EntryForm } from "../../_components/entry-form"
import { EntrySkeleton } from "../../_components/skeletons"
import { loadEntryData } from "../../_lib/data"

export const metadata = { title: "Edit · Budget" }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One transaction: change it, or delete it (after a confirm). */
export default function BudgetTransactionPage({ params }: PageProps<"/tg/budget/t/[id]">) {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/budget/recent" label="Recent" />
      <Suspense fallback={<EntrySkeleton />}>
        <Body params={params} />
      </Suspense>
    </div>
  )
}

async function Body({ params }: Pick<PageProps<"/tg/budget/t/[id]">, "params">) {
  const { id } = await params
  const viewer = await requireMiniAppViewer(UUID.test(id) ? `/tg/budget/t/${id}` : "/tg/budget/recent")
  const transaction = UUID.test(id) ? await actions.getTransaction.handler({ id }) : null
  if (!transaction) {
    return <p className="glass text-small rounded-xl p-4 text-muted-foreground">That transaction doesn&apos;t exist any more.</p>
  }

  if (transaction.transferId) {
    return (
      <div className="glass grid gap-2 rounded-xl p-4">
        <p className="text-body-strong tabular-nums">{formatMoney(transaction.amountMinor, transaction.currency, viewer.locale, { signed: true })}</p>
        <p className="text-small text-muted-foreground">
          A transfer on {transaction.accountName}, {formatDay(transaction.occurredOn, viewer.locale)}. Transfers are changed in the full app.
        </p>
        <OpenFullApp href="/app/budget/transactions" label="Open transactions" />
      </div>
    )
  }

  const data = await loadEntryData(viewer)
  // An archived account or category still shows on the transaction it belongs to.
  if (!data.accounts.some((a) => a.id === transaction.accountId)) {
    data.accounts = [...data.accounts, { id: transaction.accountId, name: transaction.accountName, currency: transaction.currency }]
  }
  const kind = transaction.amountMinor < 0 ? "expense" : "income"
  const list = kind === "expense" ? data.expense : data.income
  if (transaction.categoryId && !list.some((c) => c.id === transaction.categoryId)) {
    list.push({
      id: transaction.categoryId,
      name: transaction.categoryName ?? "Category",
      parentName: null,
      color: transaction.categoryColor ?? "accent-500",
      kind,
      uses: 0,
    })
  }

  return (
    <EntryForm
      data={data}
      editing={{
        id: transaction.id,
        accountId: transaction.accountId,
        categoryId: transaction.categoryId,
        amountMinor: transaction.amountMinor,
        occurredOn: transaction.occurredOn,
        note: transaction.note,
        tags: transaction.tags,
      }}
    />
  )
}
