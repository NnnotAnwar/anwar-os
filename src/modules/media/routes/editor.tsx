import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { requireViewer } from "@/core/auth"
import { todayIn } from "@/modules/budget/lib/dates"
import { actions } from "../actions"
import { MediaEditor } from "../components/media-editor"
import { mediaKinds, type MediaKind } from "../schema"

const getItem = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/media/[id]">): Promise<Metadata> {
  const item = await getItem((await params).id)
  return { title: item?.title ?? "Not found" }
}

export default function MediaDetailPage({ params }: PageProps<"/app/media/[id]">) {
  return (
    <Page>
      <Suspense fallback={<EditorSkeleton />}>
        <Loader params={params} />
      </Suspense>
    </Page>
  )
}

async function Loader({ params }: Pick<PageProps<"/app/media/[id]">, "params">) {
  const { id } = await params
  const [viewer, item] = await Promise.all([requireViewer(), getItem(id)])
  if (!item) notFound()
  // Each link visit starts from the saved item: Next keeps a left page alive,
  // so a change made elsewhere (the list, a bot) would show stale and the next
  // autosave would write the old values back.
  return (
    <FreshEachVisit>
      <MediaEditor
        key={item.id}
        item={item}
        today={todayIn(viewer.timezone)}
        timezone={viewer.timezone}
        locale={viewer.locale}
      />
    </FreshEachVisit>
  )
}

export function NewMediaPage({ searchParams }: PageProps<"/app/media/new">) {
  return (
    <Page>
      <FreshEachVisit>
        <Suspense fallback={<EditorSkeleton />}>
          <NewMedia searchParams={searchParams} />
        </Suspense>
      </FreshEachVisit>
    </Page>
  )
}

async function NewMedia({ searchParams }: Pick<PageProps<"/app/media/new">, "searchParams">) {
  const [viewer, params] = await Promise.all([requireViewer(), searchParams])
  const kind = (mediaKinds as readonly string[]).includes(String(params.kind)) ? (params.kind as MediaKind) : "book"
  return (
    <MediaEditor item={null} defaultKind={kind} today={todayIn(viewer.timezone)} timezone={viewer.timezone} locale={viewer.locale} />
  )
}

function EditorSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4" aria-hidden>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-11 w-56 rounded-lg" />
      <Skeleton className="h-40 rounded-xl" />
      <Skeleton className="h-96 rounded-xl" />
    </div>
  )
}
