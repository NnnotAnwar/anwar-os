import { Suspense } from "react"
import { Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { AnalyticsNav } from "../components/analytics-nav"
import { ShiftellaHealthView } from "../components/shiftella-health"
import { ShiftellaNav } from "../components/shiftella-nav"
import { shiftellaHealth } from "../shiftella-source"

export default function ShiftellaHealthPage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-5xl gap-4">
        <PageHeader
          eyebrow="Shiftella"
          title="Analytics"
          description="Whether Shiftella is up, what breaks in the app, and what its database checks about itself."
        />
        <div className="flex flex-wrap gap-2">
          <AnalyticsNav current="/app/analytics/shiftella" />
          <ShiftellaNav current="/app/analytics/shiftella/health" />
        </div>
        <Suspense
          fallback={
            <SkeletonExit>
              <HealthSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Health />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function Health() {
  const viewer = await requireViewer()
  return <ShiftellaHealthView initial={await shiftellaHealth()} timezone={viewer.timezone} />
}

function HealthSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-44 rounded-xl" />
        <Skeleton className="h-44 rounded-xl" />
      </div>
      <Skeleton className="h-24 rounded-xl" />
      <Skeleton className="h-64 rounded-xl" />
    </div>
  )
}
