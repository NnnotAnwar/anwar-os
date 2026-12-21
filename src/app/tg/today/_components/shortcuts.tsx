import { Suspense, type ReactNode } from "react"
import { AddressBook, Inbox, NotebookPen, SuitcaseRolling, Wrench } from "@/components/icons"
import { getViewer } from "@/core/auth"
import type { BadgeLoader } from "@/core/module"
import { actions as inbox } from "@/modules/inbox/actions"
import { badge as maintenanceBadge } from "@/modules/maintenance/badge"
import { badge as peopleBadge } from "@/modules/people/badge"
import { badge as tripsBadge } from "@/modules/trips/badge"
import { MoreSheet } from "./more-sheet"
import { ShortcutLink } from "./shortcut-link"

/**
 * The Today header's way to osbot's other Mini App screens: the Inbox (with
 * how many items wait) and Quick note as icons, then More: a sheet with Trip,
 * Maintenance and People, each with what's waiting there (the modules' own
 * badges). Three icons and "Open full app" fit a 375px screen; more wouldn't.
 * Pages below Today, so Telegram's back button brings the owner back here.
 */
export function TodayShortcuts() {
  return (
    <>
      <ShortcutLink href="/tg/inbox" label="Inbox" icon={<Inbox className="size-5" />}>
        <Suspense fallback={null}>
          <InboxBadge />
        </Suspense>
      </ShortcutLink>
      <ShortcutLink href="/tg/note" label="Quick note" icon={<NotebookPen className="size-5" />} />
      <MoreSheet
        links={[
          { href: "/tg/trip", label: "Trip", icon: <SuitcaseRolling className="size-5" />, hint: <Hint loader={tripsBadge} fallback="Today's plan, tickets, packing" /> },
          {
            href: "/tg/maintenance",
            label: "Maintenance",
            icon: <Wrench className="size-5" />,
            hint: <Hint loader={maintenanceBadge} fallback="Nothing overdue" />,
          },
          {
            href: "/tg/people",
            label: "People",
            icon: <AddressBook className="size-5" />,
            hint: <Hint loader={peopleBadge} fallback="Birthdays, catch-ups, contacts" />,
          },
        ]}
      />
    </>
  )
}

async function InboxBadge(): Promise<ReactNode> {
  if (!(await getViewer())) return null
  const waiting = await inbox.count.handler({})
  if (waiting <= 0) return null
  return (
    <span className="absolute top-1 right-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
      {waiting > 99 ? "99+" : waiting}
      <span className="sr-only"> to sort</span>
    </span>
  )
}

/** The module's sidebar badge ("2 · Overdue", "1 · Birthday soon"), or a plain line. */
function Hint({ loader, fallback }: { loader: BadgeLoader; fallback: string }) {
  return (
    <Suspense fallback={fallback}>
      <BadgeLine loader={loader} fallback={fallback} />
    </Suspense>
  )
}

async function BadgeLine({ loader, fallback }: { loader: BadgeLoader; fallback: string }) {
  if (!(await getViewer())) return fallback
  const badge = await loader().catch(() => null)
  if (!badge) return fallback
  return (
    <span className="font-medium text-text-accent">
      <span className="mr-1.5 inline-grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 align-[1px] text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
        {badge.count}
      </span>
      {badge.label.charAt(0).toUpperCase() + badge.label.slice(1)}
    </span>
  )
}
