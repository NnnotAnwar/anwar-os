import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Page, Reveal, SkeletonExit } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { hasModule, runModuleAction } from "@/core/module-actions"
import { requireViewer } from "@/core/auth"
import type { DocumentsList } from "@/modules/documents/schema"
import { actions, formContext, tripBudget, tripWeather } from "../actions"
import { BudgetSection } from "../components/budget-section"
import { DocumentsSection } from "../components/documents-section"
import { PackingSection } from "../components/packing-section"
import { PlanSection } from "../components/plan-section"
import { TicketsSection } from "../components/tickets-section"
import { TripForm } from "../components/trip-form"
import { TripHeader } from "../components/trip-header"
import { WeatherSection } from "../components/weather-section"
import type { TripDetail, TripDocumentOption } from "../schema"

const getTrip = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

export async function generateMetadata({ params }: PageProps<"/app/trips/[id]">): Promise<Metadata> {
  const trip = await getTrip((await params).id)
  return { title: trip?.name ?? "Trip not found" }
}

/** /app/trips/<id>: the trip's page, section by section; money and weather stream in. */
export default function TripPage({ params }: PageProps<"/app/trips/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

/** The owner's ID documents to choose from (names, kinds and expiry only); none when Documents is off. */
async function documentOptions(): Promise<{
  available: boolean
  options: TripDocumentOption[]
}> {
  if (!(await hasModule("documents"))) return { available: false, options: [] }
  const list = await runModuleAction<DocumentsList>("documents", "list", {
    limit: 200,
  }).catch(() => null)
  return {
    available: list !== null,
    options: (list?.documents ?? []).map((d) => ({
      id: d.id,
      name: d.name,
      kind: d.kind,
      expiresOn: d.expiresOn,
    })),
  }
}

async function Detail({ params }: Pick<PageProps<"/app/trips/[id]">, "params">) {
  const { id } = await params
  const [trip, documents, viewer] = await Promise.all([getTrip(id), documentOptions(), requireViewer()])
  if (!trip) notFound()
  // Each link visit starts from the saved trip: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <article key={trip.id} className="mx-auto grid w-full max-w-3xl gap-4">
        <TripHeader trip={trip} />
        <PlanSection tripId={trip.id} startsOn={trip.startsOn} endsOn={trip.endsOn} today={trip.today} items={trip.items} />
        <TicketsSection tripId={trip.id} files={trip.files} folderId={trip.folderId} />
        <DocumentsSection tripId={trip.id} check={trip.documents} options={documents.options} documentsAvailable={documents.available} />
        <PackingSection tripId={trip.id} items={trip.packingItems} />
        <Suspense fallback={<SectionSkeleton />}>
          <Reveal>
            <Budget trip={trip} locale={viewer.locale} />
          </Reveal>
        </Suspense>
        <Suspense
          fallback={
            <SkeletonExit>
              <SectionSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <Weather trip={trip} />
          </Reveal>
        </Suspense>
      </article>
    </FreshEachVisit>
  )
}

async function Budget({ trip, locale }: { trip: TripDetail; locale: string }) {
  const budget = await tripBudget(trip, trip.today).catch(() => null)
  return <BudgetSection budget={budget} locale={locale} />
}

async function Weather({ trip }: { trip: TripDetail }) {
  const weather = await tripWeather(trip, trip.today).catch(() => null)
  return <WeatherSection weather={weather} />
}

export async function generateEditMetadata({ params }: PageProps<"/app/trips/[id]/edit">): Promise<Metadata> {
  const trip = await getTrip((await params).id)
  return { title: trip ? `Edit ${trip.name}` : "Trip not found" }
}

/** /app/trips/<id>/edit */
export function EditTripPage({ params }: PageProps<"/app/trips/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/trips/[id]/edit">, "params">) {
  const [trip, context] = await Promise.all([getTrip((await params).id), formContext()])
  if (!trip) notFound()
  // Each link visit starts from the saved trip: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <TripForm key={trip.id} trip={trip} baseCurrency={context.baseCurrency} today={context.today} />
    </FreshEachVisit>
  )
}

/** /app/trips/new */
export function NewTripPage() {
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
  const context = await formContext()
  return <TripForm trip={null} baseCurrency={context.baseCurrency} today={context.today} />
}

function SectionSkeleton() {
  return <Skeleton className="h-40 rounded-xl" aria-hidden />
}

function DetailSkeleton() {
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-4" aria-hidden>
      <Skeleton className="h-9 w-32" />
      <Skeleton className="h-40 rounded-xl" />
      <Skeleton className="h-11 rounded-full" />
      <Skeleton className="h-56 rounded-xl" />
    </div>
  )
}
