import { Suspense } from "react"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/goals/actions"
import { ListSkeleton } from "../_components/bits"
import { GoalList } from "../_components/goal-list"

export const metadata = { title: "Goals" }

export default function TodayGoalsPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={3} />}>
      <Goals />
    </Suspense>
  )
}

/** This year's active goals with their progress (the viewer's year, as in the app). */
async function Goals() {
  const viewer = await requireMiniAppViewer("/tg/today/goals")
  const goals = await actions.list.handler({ status: ["active"], limit: 50 })
  return <GoalList goals={goals} locale={viewer.locale} />
}
