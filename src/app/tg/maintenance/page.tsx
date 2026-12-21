import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { MiniAppFrame } from "@/components/telegram/mini-app-frame"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/maintenance/actions"
import { groupOf } from "@/modules/maintenance/lib/status"
import { ListSkeleton } from "../today/_components/bits"
import { MaintenanceScreen } from "./_components/maintenance-screen"

export const metadata = { title: "Maintenance" }

/**
 * osbot's Maintenance Mini App (startapp=maintenance, the 📱 button on a
 * reminder card, or More on Today): Overdue and Due soon, done or snoozed in
 * a tap through the maintenance module.
 */
export default function MaintenanceMiniAppPage() {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/today" label="Today" />
      <MiniAppFrame title="Maintenance" fullAppHref="/app/maintenance" sections={[]}>
        <Suspense fallback={<ListSkeleton rows={4} />}>
          <Body />
        </Suspense>
      </MiniAppFrame>
    </div>
  )
}

async function Body() {
  await requireMiniAppViewer("/tg/maintenance")
  // Every open item (soonest first), kept to the module's own Overdue and Due soon groups.
  const { items } = await actions.list.handler({ includeDone: false, limit: 500 })
  const shown = items.filter((item) => groupOf(item.status) === "overdue" || groupOf(item.status) === "soon")
  return <MaintenanceScreen items={shown} later={items.length - shown.length} />
}
