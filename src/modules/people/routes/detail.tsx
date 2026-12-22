import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { PersonLoans } from "@/modules/loans/components/person-loans"
import { hasModule, runModuleAction } from "@/core/module-actions"
import { actions, viewerClock } from "../actions"
import { PersonForm } from "../components/person-form"
import { PersonView } from "../components/person-view"
import type { GiftPriceWatch, PersonDetail } from "../schema"

const getPerson = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

const knownTags = async () => (await actions.tags.handler({})).map((t) => t.tag)

export async function generateMetadata({ params }: PageProps<"/app/people/[id]">): Promise<Metadata> {
  const person = await getPerson((await params).id)
  return { title: person?.name ?? "Person not found" }
}

/** /app/people/<id> */
export default function PersonPage({ params }: PageProps<"/app/people/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/people/[id]">, "params">) {
  const person = await getPerson((await params).id)
  if (!person) notFound()
  // Other modules' sections about this person (each renders nothing when it has nothing to say).
  const extra = (
    <Suspense fallback={null}>
      <PersonLoans personId={person.id} />
    </Suspense>
  )
  // Each link visit starts from the saved person: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <PersonView key={person.id} person={person} giftWatches={await giftWatches(person)} extra={extra} />
    </FreshEachVisit>
  )
}

/**
 * The Price watch module's watches of this person's gift ideas, or null when
 * that module is off (then there's no "Watch price" toggle). A failure only
 * hides the toggle; the page still shows.
 */
async function giftWatches(person: PersonDetail): Promise<GiftPriceWatch[] | null> {
  if (!(await hasModule("prices"))) return null
  const giftIds = person.gifts.filter((g) => g.url).map((g) => g.id)
  if (!giftIds.length) return []
  try {
    return await runModuleAction<GiftPriceWatch[]>("prices", "giftWatches", { giftIds })
  } catch (error) {
    console.error("gift price watches failed", error)
    return null
  }
}

export async function generateEditMetadata({ params }: PageProps<"/app/people/[id]/edit">): Promise<Metadata> {
  const person = await getPerson((await params).id)
  return { title: person ? `Edit ${person.name}` : "Person not found" }
}

/** /app/people/<id>/edit */
export function EditPersonPage({ params }: PageProps<"/app/people/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/people/[id]/edit">, "params">) {
  const person = await getPerson((await params).id)
  if (!person) notFound()
  // Each link visit starts from the saved person: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <PersonForm key={person.id} person={person} knownTags={await knownTags()} today={person.today} />
    </FreshEachVisit>
  )
}

/** /app/people/new */
export function NewPersonPage() {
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
  const [{ today }, tags] = await Promise.all([viewerClock(), knownTags()])
  return <PersonForm person={null} knownTags={tags} today={today} />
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
