import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { hasModule } from "@/core/module-actions"
import { actions, viewerClock } from "../actions"
import { ItemForm } from "../components/item-form"
import { ItemView } from "../components/item-view"
import { templateById } from "../lib/templates"

const getItem = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/maintenance/[id]">): Promise<Metadata> {
  const item = await getItem((await params).id)
  return { title: item?.title ?? "Not found" }
}

/** /app/maintenance/<id> */
export default function ItemPage({ params }: PageProps<"/app/maintenance/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/maintenance/[id]">, "params">) {
  const { id } = await params
  const [item, budget] = await Promise.all([getItem(id), hasModule("budget")])
  if (!item) notFound()
  // Each link visit starts from the saved item: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <ItemView key={item.id} item={item} budget={budget} />
    </FreshEachVisit>
  )
}

export async function generateEditMetadata({ params }: PageProps<"/app/maintenance/[id]/edit">): Promise<Metadata> {
  const item = await getItem((await params).id)
  return { title: item ? `Edit ${item.title}` : "Not found" }
}

/** /app/maintenance/<id>/edit */
export function EditItemPage({ params }: PageProps<"/app/maintenance/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/maintenance/[id]/edit">, "params">) {
  const item = await getItem((await params).id)
  if (!item) notFound()
  // Each link visit starts from the saved item: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <ItemForm key={item.id} item={item} template={null} today={item.today} />
    </FreshEachVisit>
  )
}

/** /app/maintenance/new[?template=<id>] */
export function NewItemPage({ searchParams }: PageProps<"/app/maintenance/new">) {
  return (
    <Page>
      <FreshEachVisit>
        <Suspense fallback={<DetailSkeleton />}>
          <New searchParams={searchParams} />
        </Suspense>
      </FreshEachVisit>
    </Page>
  )
}

async function New({ searchParams }: Pick<PageProps<"/app/maintenance/new">, "searchParams">) {
  const query = await searchParams
  const id = Array.isArray(query.template) ? query.template[0] : query.template
  const template = id ? templateById(id) : null
  const { today } = await viewerClock()
  return <ItemForm key={template?.id ?? "blank"} item={null} template={template} today={today} />
}

function DetailSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4" aria-hidden>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-24 rounded-xl" />
    </div>
  )
}
