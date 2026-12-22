import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { FreshEachVisit } from "@/components/fresh-each-visit"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { actions } from "../actions"
import { WatchView } from "../components/watch-view"

const getWatch = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/prices/[id]">): Promise<Metadata> {
  const watch = await getWatch((await params).id)
  return { title: watch?.title ?? "Not found" }
}

/** /app/prices/<id> */
export default function WatchPage({ params }: PageProps<"/app/prices/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/prices/[id]">, "params">) {
  const [{ id }, viewer] = await Promise.all([params, requireViewer()])
  const watch = await getWatch(id)
  if (!watch) notFound()
  // Each link visit starts from the saved watch (Next keeps a left page alive:
  // alerts changed since, e.g. through the assistant, would show as they were).
  return (
    <FreshEachVisit>
      <WatchView key={watch.id} watch={watch} timeZone={viewer.timezone} />
    </FreshEachVisit>
  )
}

function DetailSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4" aria-hidden>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-60 rounded-xl" />
    </div>
  )
}
