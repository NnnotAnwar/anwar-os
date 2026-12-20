import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { MiniAppFrame } from "@/components/telegram/mini-app-frame"
import { Skeleton } from "@/components/ui/skeleton"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/inbox/actions"
import { InboxTriage } from "./_components/inbox-triage"

export const metadata = { title: "Inbox" }

/** Oldest first, like the full app; past this the rest waits for the next open. */
const LIMIT = 200

/**
 * osbot's Inbox Mini App (startapp=inbox, or the Inbox icon on Today): one
 * card at a time, filed through the inbox module's own process and delete.
 */
export default function InboxMiniAppPage() {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/today" label="Today" />
      <MiniAppFrame title="Inbox" fullAppHref="/app/inbox" sections={[]}>
        <Suspense fallback={<TriageSkeleton />}>
          <Body />
        </Suspense>
      </MiniAppFrame>
    </div>
  )
}

async function Body() {
  const viewer = await requireMiniAppViewer("/tg/inbox")
  const [items, total] = await Promise.all([actions.list.handler({ processed: false, limit: LIMIT }), actions.count.handler({})])
  return <InboxTriage items={items} total={total} now={new Date().toISOString()} locale={viewer.locale} />
}

function TriageSkeleton() {
  return (
    <div className="grid gap-3" aria-hidden>
      <Skeleton className="h-4 w-24 rounded-md" />
      <Skeleton className="h-40 rounded-xl" />
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-16 rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-11 rounded-xl" />
    </div>
  )
}
