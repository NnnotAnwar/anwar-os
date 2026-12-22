import { FreshEachVisit } from "@/components/fresh-each-visit"
import { Suspense } from "react"
import { Page } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { calendarDate } from "@/lib/time"
import { getPublicCv } from "@/modules/cv/public"
import { actions as goalActions } from "@/modules/goals/actions"
import { actions as mediaActions } from "@/modules/media/actions"
import { actions } from "../actions"
import { NowSettingsForm } from "../components/now-settings-form"

/** /app/now: what the public /now page says and shows. */
export default function NowSettingsPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl gap-6">
        <PageHeader
          eyebrow="Public site"
          title="Now page"
          description="What visitors see on /now. It's built from your goals, projects, writing and what you're reading, so it stays current on its own."
        />
        <Suspense fallback={<FormSkeleton />}>
          <Loader />
        </Suspense>
      </div>
    </Page>
  )
}

async function Loader() {
  const viewer = await requireViewer()
  const year = calendarDate(new Date(), viewer.timezone).year
  const [settings, goals, media, cv] = await Promise.all([
    actions.get.handler({}),
    goalActions.list.handler({ year, status: ["active", "done"], limit: 50 }),
    mediaActions.list.handler({ status: ["in_progress"], limit: 50 }),
    getPublicCv().catch(() => null),
  ])
  // Each link visit starts from what's saved: Next keeps a left page alive, so
  // a book started (or a goal added) since showed with its switch off.
  return (
    <FreshEachVisit>
      <NowSettingsForm
        settings={settings}
        goals={goals.map((g) => ({ id: g.id, title: g.title, status: g.status, showOnNow: g.showOnNow }))}
        media={media.map((m) => ({ id: m.id, title: m.title, kind: m.kind, creator: m.creator, showOnNow: m.showOnNow }))}
        year={year}
        cvLocation={cv?.profile?.location ?? ""}
        timezone={viewer.timezone}
        locale={viewer.locale}
      />
    </FreshEachVisit>
  )
}

function FormSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      {/* The save status and the "open /now" button above the form. */}
      <div className="flex min-h-9 items-center gap-2">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="ml-auto h-11 w-24 rounded-lg md:h-7" />
      </div>
      <Skeleton className="h-48 rounded-xl" />
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  )
}
