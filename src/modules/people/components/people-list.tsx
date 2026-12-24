"use client"

import { useMemo, useState } from "react"
import Link from "next/link"
import { ChevronRightIcon, Gift, SearchIcon } from "@/components/icons"
import { usePendingRemovals } from "@/components/list/pending"
import { NAV_FORWARD } from "@/components/motion"
import { Input } from "@/components/ui/input"
import { foldAccents } from "@/lib/search-text"
import { cn } from "@/lib/utils"
import { birthdayWhen, formatBirthday } from "../lib/birthdays"
import { dueLabel, isOverdue, lastTalkedLabel } from "../lib/cadence"
import type { PersonItem } from "../schema"
import { Avatar } from "./bits"

/** What a person row says under the name: the birthday if it's soon, how long since you talked, the cadence. */
function facts(person: PersonItem, today: string) {
  const out: string[] = []
  if (person.nextBirthday && person.birthday) {
    out.push(person.nextBirthday.daysLeft <= 30 ? `🎂 ${birthdayWhen(person.nextBirthday.daysLeft)}` : `🎂 ${formatBirthday({ ...person.birthday, year: null })}`)
  }
  if (person.lastTalkedOn) out.push(lastTalkedLabel(person.contact.daysSince))
  const due = dueLabel(person.contact, today)
  if (due && isOverdue(person.contact)) out.push(due)
  return out
}

/** Everyone A–Z, with a filter (name, tag, notes) and tag chips. Deletes waiting for Undo are already gone. */
export function PeopleList({ people, today, tags }: { people: PersonItem[]; today: string; tags: { tag: string; count: number }[] }) {
  const removed = usePendingRemovals()
  const [query, setQuery] = useState("")
  const [tag, setTag] = useState<string | null>(null)
  const shown = useMemo(() => {
    // Accents and case don't matter: "jiri" finds "Jiří".
    const fold = (text: string) => foldAccents(text).toLowerCase()
    const q = fold(query.trim())
    return people.filter(
      (p) =>
        !removed.has(p.id) &&
        (!tag || p.tags.includes(tag)) &&
        (!q || fold(p.name).includes(q) || p.tags.some((t) => fold(t).includes(q))),
    )
  }, [people, removed, query, tag])

  return (
    <section aria-labelledby="people-everyone" className="grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id="people-everyone" className="text-card-title">
          Everyone <span className="text-meta text-muted-foreground tabular-nums">{shown.length}</span>
        </h2>
        <label className="relative ml-auto w-full sm:w-64">
          <span className="sr-only">Filter people</span>
          <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by name or tag"
            className="h-11 pl-9 text-base md:h-9 md:text-sm"
          />
        </label>
      </div>
      {tags.length > 0 && (
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="group" aria-label="Tags">
          {[{ tag: null, count: people.length }, ...tags].map((t) => (
            <button
              key={t.tag ?? "all"}
              type="button"
              aria-pressed={tag === t.tag}
              onClick={() => setTag(t.tag)}
              className={cn(
                "text-small h-11 shrink-0 rounded-full px-3 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8",
                tag === t.tag ? "bg-primary text-primary-foreground" : "bg-track text-muted-foreground hover:text-foreground",
              )}
            >
              {t.tag ?? "All"} <span className="tabular-nums opacity-70">{t.count}</span>
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 ? (
        <p className="text-meta text-muted-foreground">Nobody matches. Try another name or tag.</p>
      ) : (
        <ul className="motion-list grid gap-2" aria-label="People A to Z">
          {shown.map((person) => {
            const lines = facts(person, today)
            return (
              <li key={person.id}>
                <Link
                  href={`/app/people/${person.id}`}
                  transitionTypes={NAV_FORWARD}
                  className="glass press flex min-h-16 items-center gap-3 rounded-xl p-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:p-4"
                >
                  <Avatar name={person.name} photoFileId={person.photoFileId} />
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="text-body-strong truncate">{person.name}</span>
                      {person.tags.slice(0, 2).map((t) => (
                        <span key={t} className="text-caption shrink-0 rounded-full bg-track px-1.5 text-muted-foreground max-sm:hidden">
                          {t}
                        </span>
                      ))}
                    </span>
                    <span
                      className={cn(
                        "text-caption truncate tabular-nums",
                        isOverdue(person.contact) ? "text-warning-text" : "text-muted-foreground",
                      )}
                    >
                      {lines.length ? (
                        lines.join(" · ")
                      ) : person.tags.length ? (
                        // Wider screens show the tags as chips beside the name already.
                        <>
                          <span className="sm:hidden">{person.tags.join(", ")}</span>
                          <span className="max-sm:hidden">No birthday or reminder yet</span>
                        </>
                      ) : (
                        "No details yet"
                      )}
                    </span>
                  </span>
                  {person.openGifts > 0 && (
                    <span className="text-caption flex shrink-0 items-center gap-0.5 text-muted-foreground tabular-nums" aria-label={`${person.openGifts} gift ideas`}>
                      <Gift className="size-3.5" />
                      {person.openGifts}
                    </span>
                  )}
                  <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
