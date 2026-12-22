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

const getItem = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/warranties/[id]">): Promise<Metadata> {
  const item = await getItem((await params).id)
  return { title: item?.name ?? "Not found" }
}

/** /app/warranties/<id> */
export default function WarrantyPage({ params }: PageProps<"/app/warranties/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/warranties/[id]">, "params">) {
  const item = await getItem((await params).id)
  if (!item) notFound()
  return <ItemView key={item.id} item={item} />
}

export async function generateEditMetadata({ params }: PageProps<"/app/warranties/[id]/edit">): Promise<Metadata> {
  const item = await getItem((await params).id)
  return { title: item ? `Edit ${item.name}` : "Not found" }
}

/** /app/warranties/<id>/edit */
export function EditWarrantyPage({ params }: PageProps<"/app/warranties/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/warranties/[id]/edit">, "params">) {
  const [item, budget] = await Promise.all([getItem((await params).id), hasModule("budget")])
  if (!item) notFound()
  return <ItemForm key={item.id} item={item} today={item.today} budget={budget} />
}

/** /app/warranties/new */
export function NewWarrantyPage() {
  return (
    <Page>
      <FreshEachVisit>
        <Suspense fallback={<DetailSkeleton />}>
          <New />
        </Suspense>
      </FreshEachVisit>
    </Page>
  )
}

async function New() {
  const [{ today }, budget] = await Promise.all([viewerClock(), hasModule("budget")])
  return <ItemForm item={null} today={today} budget={budget} />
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
