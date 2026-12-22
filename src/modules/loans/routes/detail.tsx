import { FreshEachVisit } from "@/components/fresh-each-visit"
import { cache, Suspense } from "react"
import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { asc } from "drizzle-orm"
import { z } from "zod"
import { Page } from "@/components/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { asViewer } from "@/core/auth"
import { hasModule } from "@/core/module-actions"
import { peoplePeople } from "@/db/schema"
import { actions, viewerClock } from "../actions"
import { LoanForm, type PersonOption } from "../components/loan-form"
import { LoanView } from "../components/loan-view"

const getLoan = cache(async (id: string) => (z.uuid().safeParse(id).success ? actions.get.handler({ id }) : null))

/** Everyone in People, A–Z, to pick who (names only; RLS scopes it to the viewer). */
async function peopleOptions(): Promise<PersonOption[]> {
  if (!(await hasModule("people"))) return []
  return asViewer((tx) => tx.select({ id: peoplePeople.id, name: peoplePeople.name }).from(peoplePeople).orderBy(asc(peoplePeople.name)))
}

export async function generateMetadata({ params }: PageProps<"/app/loans/[id]">): Promise<Metadata> {
  const loan = await getLoan((await params).id)
  return { title: loan?.title ?? "Not found" }
}

/** /app/loans/<id> */
export default function LoanPage({ params }: PageProps<"/app/loans/[id]">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Detail params={params} />
      </Suspense>
    </Page>
  )
}

async function Detail({ params }: Pick<PageProps<"/app/loans/[id]">, "params">) {
  const loan = await getLoan((await params).id)
  if (!loan) notFound()
  // Each link visit starts from the saved loan: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <LoanView key={loan.id} loan={loan} />
    </FreshEachVisit>
  )
}

export async function generateEditMetadata({ params }: PageProps<"/app/loans/[id]/edit">): Promise<Metadata> {
  const loan = await getLoan((await params).id)
  return { title: loan ? `Edit ${loan.title}` : "Not found" }
}

/** /app/loans/<id>/edit */
export function EditLoanPage({ params }: PageProps<"/app/loans/[id]/edit">) {
  return (
    <Page>
      <Suspense fallback={<DetailSkeleton />}>
        <Edit params={params} />
      </Suspense>
    </Page>
  )
}

async function Edit({ params }: Pick<PageProps<"/app/loans/[id]/edit">, "params">) {
  const [loan, people] = await Promise.all([getLoan((await params).id), peopleOptions()])
  if (!loan) notFound()
  // Each link visit starts from the saved loan: Next keeps a left page alive,
  // so its fields (and any dialog left open) would show the last visit's values.
  return (
    <FreshEachVisit>
      <LoanForm key={loan.id} loan={loan} today={loan.today} people={people} />
    </FreshEachVisit>
  )
}

/** /app/loans/new[?person=<id>][&direction=borrowed] */
export function NewLoanPage({ searchParams }: PageProps<"/app/loans/new">) {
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

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)

async function New({ searchParams }: Pick<PageProps<"/app/loans/new">, "searchParams">) {
  const query = await searchParams
  const [{ today }, people] = await Promise.all([viewerClock(), peopleOptions()])
  const person = one(query.person)
  const direction = one(query.direction) === "borrowed" ? "borrowed" : "lent"
  return <LoanForm loan={null} today={today} people={people} initialPersonId={person ?? null} initialDirection={direction} />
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
