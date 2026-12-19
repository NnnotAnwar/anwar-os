import { Suspense } from "react"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/tasks/actions"
import { ListSkeleton } from "./_components/bits"
import { TodayTasks } from "./_components/today-tasks"

export const metadata = { title: "Tasks · Today" }

export default function TodayTasksPage() {
  return (
    <Suspense fallback={<ListSkeleton rows={5} />}>
      <Tasks />
    </Suspense>
  )
}

async function Tasks() {
  await requireMiniAppViewer("/tg/today")
  const { tasks, total, today } = await actions.dueToday.handler({ limit: 100 })
  return <TodayTasks tasks={tasks} total={total} today={today} />
}
