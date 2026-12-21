import { Suspense } from "react"
import Link from "next/link"
import { AddressBook, Lock, Plus } from "@/components/icons"
import { NAV_FORWARD, Page, Reveal, SkeletonExit } from "@/components/motion"
import { PageHeader } from "@/components/shell/page-header"
import { buttonVariants } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { actions } from "../actions"
import { PeopleList } from "../components/people-list"
import { UpcomingSection } from "../components/upcoming"

export default function PeoplePage() {
  return (
    <Page>
      <div className="mx-auto grid w-full max-w-3xl gap-4">
        <Suspense
          fallback={
            <SkeletonExit>
              <ListSkeleton />
            </SkeletonExit>
          }
        >
          <Reveal>
            <People />
          </Reveal>
        </Suspense>
      </div>
    </Page>
  )
}

async function People() {
  const [{ people, today }, upcoming, tags] = await Promise.all([
    actions.list.handler({ limit: 500 }),
    actions.upcoming.handler({ days: 30 }),
    actions.tags.handler({}),
  ])

  return (
    <div className="grid gap-4">
      <PageHeader
        eyebrow="Private"
        title="People"
        meta={people.length > 0 ? `${people.length}` : undefined}
        description={people.length > 0 ? "Birthdays, how to reach them, when you last talked. osbot reminds you in Telegram." : undefined}
        actions={
          people.length > 0 ? (
            <Link href="/app/people/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
              <Plus />
              New person
            </Link>
          ) : undefined
        }
      />
      {people.length > 0 ? (
        <>
          <UpcomingSection upcoming={upcoming} />
          <PeopleList people={people} today={today} tags={tags} />
        </>
      ) : (
        <Empty />
      )}
    </div>
  )
}

function Empty() {
  return (
    <section className="glass grid justify-items-start gap-3 rounded-xl p-6 [--glass-shadow:var(--shadow-glass-lg)]">
      <span aria-hidden className="flex size-12 items-center justify-center rounded-xl bg-secondary text-text-accent">
        <AddressBook className="size-6" />
      </span>
      <h2 className="text-card-title">Keep the people who matter close</h2>
      <p className="text-meta max-w-prose text-muted-foreground">
        Add birthdays, how to reach someone and how often you&apos;d like to talk. osbot reminds you in Telegram three days before a birthday
        (with your gift ideas) and on the day, and once a week about anyone you&apos;ve lost touch with.
      </p>
      <Link href="/app/people/new" transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ size: "lg" }), "h-11 md:h-9")}>
        <Plus />
        Add your first person
      </Link>
      <p className="text-caption flex items-center gap-1.5 text-muted-foreground">
        <Lock className="size-3.5" />
        Private: only you see them. Never on a public page.
      </p>
    </section>
  )
}

function ListSkeleton() {
  return (
    <div className="grid gap-4" aria-hidden>
      <Skeleton className="h-16 w-56" />
      <Skeleton className="h-40 rounded-xl" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-16 rounded-xl" />
      ))}
    </div>
  )
}
