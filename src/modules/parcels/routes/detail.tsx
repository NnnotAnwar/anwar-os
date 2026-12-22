import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { formatRelative } from "@/lib/time"
import { actions } from "../actions"
import { ParcelForm } from "../components/parcel-form"
import { ParcelView } from "../components/parcel-view"
import { parcelCarriers } from "../lib/carriers"
import { trackingProvider } from "../tracking"

const getParcel = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

/** The carriers this server tracks automatically (their provider, and key when one is needed). */
async function autoCarriers() {
  const tracked = await Promise.all(parcelCarriers.map(async (c) => ((await trackingProvider(c)) ? c : null)))
  return tracked.filter((c) => c !== null)
}

export async function generateMetadata({ params }: PageProps<"/app/parcels/[id]">): Promise<Metadata> {
  const parcel = await getParcel((await params).id)
  return { title: parcel?.title ?? "Not found" }
}

/** /app/parcels/<id> */
export default function ParcelPage({ params }: PageProps<"/app/parcels/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/parcels/[id]">, "params">) {
  const parcel = await getParcel((await params).id)
  if (!parcel) notFound()
  // After the session read above: the clock only makes this render dynamic.
  const checkedLabel = parcel.lastCheckedAt ? formatRelative(new Date(parcel.lastCheckedAt), new Date(), "en") : null
  // Each link visit starts from the saved parcel: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <ParcelView key={parcel.id} parcel={parcel} checkedLabel={checkedLabel} />
    </FreshEachVisit>
  )
}

export async function generateEditMetadata({ params }: PageProps<"/app/parcels/[id]/edit">): Promise<Metadata> {
  const parcel = await getParcel((await params).id)
  return { title: parcel ? `Edit ${parcel.title}` : "Not found" }
}

/** /app/parcels/<id>/edit */
export function EditParcelPage({ params }: PageProps<"/app/parcels/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/parcels/[id]/edit">, "params">) {
  const parcel = await getParcel((await params).id)
  if (!parcel) notFound()
  // Each link visit starts from the saved parcel: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <ParcelForm key={parcel.id} parcel={parcel} autoCarriers={await autoCarriers()} />
    </FreshEachVisit>
  )
}

/** /app/parcels/new */
export function NewParcelPage() {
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
  return <ParcelForm parcel={null} autoCarriers={await autoCarriers()} />
}

function DetailSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4" aria-hidden>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-56 rounded-xl" />
      <Skeleton className="h-40 rounded-xl" />
    </div>
  )
}
