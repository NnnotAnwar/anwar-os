import { Suspense } from "react"
import { requireMiniAppViewer } from "@/core/mini-app"
import { EntryForm } from "./_components/entry-form"
import { EntrySkeleton } from "./_components/skeletons"
import { loadEntryData } from "./_lib/data"

export const metadata = { title: "Add · Budget" }

/** Quick add: money out or in, amount, category chips (most used first), note, date. */
export default function BudgetAddPage() {
  return (
    <Suspense fallback={<EntrySkeleton />}>
      <Body />
    </Suspense>
  )
}

async function Body() {
  const viewer = await requireMiniAppViewer("/tg/budget")
  const data = await loadEntryData(viewer)
  return <EntryForm data={data} />
}
