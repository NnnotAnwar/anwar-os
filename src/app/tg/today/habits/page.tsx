import { Suspense } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/habits/actions"
import { HabitButtons } from "../_components/habit-buttons"

export const metadata = { title: "Habits" }

export default function TodayHabitsPage() {
  return (
    <Suspense fallback={<HabitsSkeleton />}>
      <Habits />
    </Suspense>
  )
}

async function Habits() {
  await requireMiniAppViewer("/tg/today/habits")
  const day = await actions.today.handler({})
  return <HabitButtons habits={day.habits} date={day.date} />
}

function HabitsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-2.5" aria-hidden>
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} className="h-24 rounded-xl" />
      ))}
    </div>
  )
}
