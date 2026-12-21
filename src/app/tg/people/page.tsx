import { Suspense } from "react"
import { BackButton } from "@/components/telegram/back-button"
import { MiniAppFrame } from "@/components/telegram/mini-app-frame"
import { Skeleton } from "@/components/ui/skeleton"
import { requireMiniAppViewer } from "@/core/mini-app"
import { actions } from "@/modules/people/actions"
import { ListSkeleton } from "../today/_components/bits"
import { PeopleScreen, type BirthdayPerson } from "./_components/people-screen"

export const metadata = { title: "People" }

/** Birthdays this far ahead (as on /app/people and /people in osbot). */
const BIRTHDAY_DAYS = 30
/** Gift ideas are loaded for this many of them. */
const WITH_GIFTS = 10

/**
 * osbot's People Mini App (startapp=people, the 📱 button on a birthday card,
 * the Saturday nudge and /people, or More on Today): upcoming birthdays with
 * their gift ideas, who to catch up with, and a search for anyone.
 */
export default function PeopleMiniAppPage() {
  return (
    <div className="grid gap-3">
      <BackButton fallbackHref="/tg/today" label="Today" />
      <MiniAppFrame title="People" fullAppHref="/app/people" sections={[]}>
        <Suspense fallback={<PeopleSkeleton />}>
          <Body />
        </Suspense>
      </MiniAppFrame>
    </div>
  )
}

async function Body() {
  await requireMiniAppViewer("/tg/people")
  const upcoming = await actions.upcoming.handler({ days: BIRTHDAY_DAYS })
  // The open gift ideas of whoever has some (the list only counts them).
  const birthdays: BirthdayPerson[] = await Promise.all(
    upcoming.birthdays.map(async (person, i) => {
      if (!person.openGifts || i >= WITH_GIFTS) return { ...person, gifts: [] }
      const detail = await actions.get.handler({ id: person.id })
      return { ...person, gifts: (detail?.gifts ?? []).filter((gift) => !gift.givenOn) }
    }),
  )
  return <PeopleScreen birthdays={birthdays} overdue={upcoming.overdue} today={upcoming.today} />
}

function PeopleSkeleton() {
  return (
    <div className="grid gap-5" aria-hidden>
      <Skeleton className="h-11 rounded-lg" />
      <ListSkeleton rows={3} />
      <ListSkeleton rows={3} />
    </div>
  )
}
