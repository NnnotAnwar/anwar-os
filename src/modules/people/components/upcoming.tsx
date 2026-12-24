"use client"

import Link from "next/link"
import { Cake, ChatsCircle } from "@/components/icons"
import { usePendingRemovals } from "@/components/list/pending"
import { NAV_FORWARD } from "@/components/motion"
import { birthdayWhen } from "../lib/birthdays"
import { cadenceLabel, lastTalkedLabel } from "../lib/cadence"
import { formatWeekdayDate } from "../lib/dates"
import type { Upcoming } from "../schema"
import { Avatar, TalkedButton } from "./bits"

/** Birthdays in the next 30 days and people overdue for a call, at the top of People. */
export function UpcomingSection({ upcoming }: { upcoming: Upcoming }) {
  const removed = usePendingRemovals()
  const birthdays = upcoming.birthdays.filter((p) => !removed.has(p.id))
  const overdue = upcoming.overdue.filter((p) => !removed.has(p.id))
  if (!birthdays.length && !overdue.length) return null
  return (
    <section aria-label="Upcoming" className="grid gap-3 md:grid-cols-2">
      {birthdays.length > 0 && (
        <div className="glass grid content-start gap-2 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)]">
          <h2 className="text-card-title flex items-center gap-2">
            <Cake className="size-4 text-text-accent" />
            Birthdays
            <span className="text-meta text-muted-foreground">next 30 days</span>
          </h2>
          <ul className="motion-list grid gap-1">
            {birthdays.map((person) => {
              const next = person.nextBirthday
              return (
                <li key={person.id}>
                  <Link
                    href={`/app/people/${person.id}`}
                    transitionTypes={NAV_FORWARD}
                    className="press -mx-2 flex min-h-14 items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-white/40 focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-white/5"
                  >
                    <Avatar name={person.name} photoFileId={person.photoFileId} />
                    <span className="grid min-w-0 flex-1">
                      <span className="text-body-strong truncate">
                        {next.daysLeft === 0 && "🎂 "}
                        {person.name}
                      </span>
                      <span className="text-caption truncate text-muted-foreground tabular-nums">
                        {formatWeekdayDate(next.date)}
                        {next.age !== null && ` · turns ${next.age}`}
                        {person.openGifts > 0 && ` · ${person.openGifts} gift ${person.openGifts === 1 ? "idea" : "ideas"}`}
                      </span>
                    </span>
                    <span
                      className={
                        next.daysLeft <= 3
                          ? "text-small shrink-0 rounded-full bg-accent-500/15 px-2 py-0.5 font-medium text-text-accent"
                          : "text-small shrink-0 text-muted-foreground"
                      }
                    >
                      {birthdayWhen(next.daysLeft)}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      )}
      {overdue.length > 0 && (
        <div className="glass grid content-start gap-2 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)]">
          <h2 className="text-card-title flex items-center gap-2">
            <ChatsCircle className="size-4 text-text-accent" />
            Time to catch up
            <span className="text-meta text-muted-foreground tabular-nums">{overdue.length}</span>
          </h2>
          <ul className="motion-list grid gap-1">
            {overdue.map((person) => (
              <li key={person.id} className="flex items-center gap-2">
                <Link
                  href={`/app/people/${person.id}`}
                  transitionTypes={NAV_FORWARD}
                  className="press -ml-2 flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 outline-none hover:bg-white/40 focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:bg-white/5"
                >
                  <Avatar name={person.name} photoFileId={person.photoFileId} />
                  <span className="grid min-w-0 flex-1">
                    <span className="text-body-strong truncate">{person.name}</span>
                    <span className="text-caption truncate text-muted-foreground">
                      {lastTalkedLabel(person.contact.daysSince)} · {cadenceLabel(person.contactEveryDays!)}
                    </span>
                  </span>
                </Link>
                <TalkedButton personId={person.id} name={person.name} compact />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
