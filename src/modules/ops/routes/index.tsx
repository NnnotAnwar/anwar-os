import { Suspense } from "react"
import NextLink from "next/link"
import { notFound } from "next/navigation"
import { Robot } from "@/components/icons"
import { NAV_TAB, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { actions as filesActions } from "@/modules/files/actions"
import { osbotStatus } from "@/modules/osbot/service"
import { actions } from "../actions"
import { ActivityList } from "../components/activity-list"
import { AlertSettingsCard } from "../components/alert-settings"
import { ErrorsPanel } from "../components/errors-panel"
import { FilesStorageTile } from "../components/files-storage-tile"
import { IndexNowTile } from "../components/indexnow-tile"
import { NotConnected } from "../components/not-connected"
import { OpsPanel } from "../components/ops-panel"
import { RestoreDrillTile } from "../components/restore-drill-tile"
import { ServerPanel } from "../components/server-panel"
import { TextSearchTile } from "../components/text-search-tile"

export default function OpsPage() {
  return (
    <Page>
      <div className="grid w-full gap-6">
        <PageHeader
          eyebrow="Control panel"
          title="Ops"
          description="Every service on the server: health, logs, restarts and deploys, the error log and the server's vitals. Protected services (web, database, proxy, agent) can only be restarted."
          actions={
            <NextLink
              href="/app/bots"
              transitionTypes={NAV_TAB}
              className="text-meta inline-flex min-h-11 items-center gap-1.5 rounded text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 sm:min-h-0"
            >
              <Robot className="size-4" />
              Bots
            </NextLink>
          }
        />
        <Suspense
          fallback={
            <SkeletonExit>
              <PanelSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Body />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

/** Its own boundary: the first certificate checks and `docker system df` can take a few seconds. */
function ServerSuspense() {
  return (
    <Suspense
      fallback={
        <SkeletonExit>
          <div className="grid gap-3" aria-hidden>
            <Skeleton className="h-4 w-20" />
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-36 rounded-xl" />
              ))}
            </div>
          </div>
        </SkeletonExit>
      }
    >
      <Reveal>
        <ServerSection />
      </Reveal>
    </Suspense>
  )
}

function ErrorsSuspense() {
  return (
    <Suspense
      fallback={
        <SkeletonExit>
          <div className="grid gap-3" aria-hidden>
            <Skeleton className="h-4 w-16" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
        </SkeletonExit>
      }
    >
      <Reveal>
        <ErrorsSection />
      </Reveal>
    </Suspense>
  )
}

async function ErrorsSection() {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") notFound()
  const errors = await actions.errors.handler({ openLimit: 100, resolvedLimit: 20 })
  return (
    <section aria-labelledby="errors-title" id="errors" className="grid scroll-mt-24 gap-3">
      <ErrorsPanel initial={errors} renderedAt={new Date().toISOString()} timezone={viewer.timezone} locale={viewer.locale} />
    </section>
  )
}

async function ServerSection() {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") notFound()
  const [status, settings, bot, files, drill, indexNow, text] = await Promise.all([
    actions.server.handler({}),
    actions.alertSettings.handler({}),
    osbotStatus(),
    actions.filesCheck.handler({}),
    actions.restoreDrill.handler({}),
    actions.indexNow.handler({}),
    filesActions.textOverview.handler({}),
  ])
  const renderedAt = new Date().toISOString()
  return (
    <section aria-labelledby="server-title" id="server" className="grid scroll-mt-24 gap-3">
      <ServerPanel initial={status} renderedAt={renderedAt} timezone={viewer.timezone} locale={viewer.locale}>
        <FilesStorageTile initial={files} renderedAt={renderedAt} timezone={viewer.timezone} locale={viewer.locale} />
        <RestoreDrillTile state={drill} renderedAt={renderedAt} timezone={viewer.timezone} locale={viewer.locale} />
        <IndexNowTile state={indexNow} timezone={viewer.timezone} locale={viewer.locale} />
        <TextSearchTile initial={text} />
      </ServerPanel>
      <AlertSettingsCard
        initial={settings}
        osbot={{ configured: bot.configured, connected: bot.connected }}
        renderedAt={renderedAt}
        timezone={viewer.timezone}
        locale={viewer.locale}
      />
    </section>
  )
}

async function Body() {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") notFound()
  const [res, events] = await Promise.all([actions.services.handler({ stats: true }), actions.events.handler({ limit: 30 })])
  const now = new Date()

  return (
    <div className="grid gap-6">
      <section aria-labelledby="services-title" className="grid gap-3">
        {res.connected ? (
          <OpsPanel initial={res.services} renderedAt={now.toISOString()} />
        ) : (
          <>
            <h2 id="services-title" className="text-eyebrow text-muted-foreground">
              Services
            </h2>
            <NotConnected offline={res} />
          </>
        )}
      </section>

      <ErrorsSuspense />

      <ServerSuspense />

      <section aria-labelledby="activity-title" id="activity" className="grid scroll-mt-24 gap-3">
        <h2 id="activity-title" className="text-eyebrow text-muted-foreground">
          Activity
        </h2>
        <ActivityList events={events} now={now} locale={viewer.locale} />
      </section>
    </div>
  )
}

function PanelSkeleton() {
  return (
    <div className="grid gap-3" aria-hidden>
      <Skeleton className="h-4 w-24" />
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-48 rounded-xl" />
        ))}
      </div>
    </div>
  )
}
