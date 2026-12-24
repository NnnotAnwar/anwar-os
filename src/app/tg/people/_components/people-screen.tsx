"use client"

import { useEffect, useState, useTransition, type FormEvent } from "react"
import { toast } from "sonner"
import { ChatsCircle, ChevronDown, ExternalLink, Gift, Loader2Icon, Search, X } from "@/components/icons"
import { fieldClass } from "@/components/editor-fields"
import { Collapse } from "@/components/motion/presence"
import { OpenFullApp } from "@/components/telegram/mini-app-frame"
import { OutboundLink } from "@/components/telegram/outbound-link"
import { haptic } from "@/components/telegram/web-app"
import { Skeleton } from "@/components/ui/skeleton"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { Avatar } from "@/modules/people/components/bits"
import { birthdayWhen, formatBirthday } from "@/modules/people/lib/birthdays"
import { cadenceLabel, dueLabel, lastTalkedLabel } from "@/modules/people/lib/cadence"
import { formatWeekdayDate } from "@/modules/people/lib/dates"
import { contactEmoji, contactHref, contactKindLabels, isWebLink } from "@/modules/people/lib/reach"
import type { Gift as GiftIdea, PersonDetail, PersonItem, Upcoming } from "@/modules/people/schema"
import { deleteInteraction, logTalk } from "@/modules/people/server-actions"
import { Empty, Section } from "../../today/_components/bits"
import { personCard, searchPeople } from "../_lib/actions"

export type BirthdayPerson = Upcoming["birthdays"][number] & { gifts: GiftIdea[] }

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/**
 * The People Mini App: a search box to find anyone and how to reach them,
 * the birthdays of the next 30 days with their open gift ideas (a linked one
 * opens the shop), and "Time to catch up" with 💬 Talked (and an optional
 * line) per person. Reads and writes go through the people module.
 */
export function PeopleScreen({ birthdays, overdue, today }: { birthdays: BirthdayPerson[]; overdue: PersonItem[]; today: string }) {
  const [query, setQuery] = useState("")
  const searching = query.trim().length > 0

  return (
    <div className="grid gap-5">
      <SearchBox value={query} onChange={setQuery} />
      {searching ? (
        <SearchResults query={query.trim()} today={today} />
      ) : (
        <>
          <Section title="Birthdays · next 30 days" meta={birthdays.length || undefined}>
            {birthdays.length === 0 ? (
              <Empty>No birthdays in the next 30 days.</Empty>
            ) : (
              <ul className="motion-list grid gap-2">
                {birthdays.map((person) => (
                  <BirthdayCard key={person.id} person={person} today={today} />
                ))}
              </ul>
            )}
          </Section>
          <Section title="Time to catch up" meta={overdue.length || undefined}>
            {overdue.length === 0 ? (
              <Empty>Nobody is overdue. You&apos;re in touch with everyone you meant to be.</Empty>
            ) : (
              <ul className="motion-list glass divide-y divide-border/60 rounded-xl">
                {overdue.map((person) => (
                  <CatchUpRow key={person.id} person={person} today={today} />
                ))}
              </ul>
            )}
          </Section>
        </>
      )}
    </div>
  )
}

function SearchBox({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <form role="search" onSubmit={(e) => e.preventDefault()} className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
      <label htmlFor="tg-people-search" className="sr-only">
        Find someone
      </label>
      <input
        id="tg-people-search"
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Name, tag or number"
        enterKeyHint="search"
        autoComplete="off"
        maxLength={100}
        className={cn(fieldClass, "h-11 pr-11 pl-9 text-base md:h-11 md:text-base [&::-webkit-search-cancel-button]:hidden")}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear the search"
          className="absolute top-0 right-0 grid size-11 place-items-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <X className="size-4" />
        </button>
      )}
    </form>
  )
}

function SearchResults({ query, today }: { query: string; today: string }) {
  const [results, setResults] = useState<{ query: string; people: PersonItem[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    // An older search that answers late must not replace a newer one.
    let live = true
    const timer = setTimeout(
      () =>
        start(async () => {
          const found = await searchPeople({ query }).catch(() => ({ ok: false as const, error: "Search didn't work. Try again." }))
          if (!live) return
          if (!found.ok) return setError(found.error)
          setError(null)
          setResults({ query, people: found.value })
        }),
      250,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  if (error) return <Empty>{error}</Empty>
  if (!results) return <ResultsSkeleton />
  if (results.people.length === 0) return <Empty>Nobody matches “{results.query}”.</Empty>
  return (
    <Section title="People" meta={pending ? <Loader2Icon className="size-3.5 animate-spin motion-reduce:animate-none" /> : results.people.length}>
      <ul className="motion-list glass divide-y divide-border/60 rounded-xl" aria-busy={pending || undefined}>
        {results.people.map((person) => (
          <ResultRow key={person.id} person={person} today={today} />
        ))}
      </ul>
    </Section>
  )
}

function ResultsSkeleton() {
  return (
    <div className="glass grid gap-3 rounded-xl p-4" aria-hidden>
      {Array.from({ length: 3 }, (_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="size-10 shrink-0 rounded-full" />
          <Skeleton className="h-4 flex-1" />
        </div>
      ))}
    </div>
  )
}

/** A search hit: tap for how to reach them. */
function ResultRow({ person, today }: { person: PersonItem; today: string }) {
  const [open, setOpen] = useState(false)
  const meta = [person.tags.slice(0, 2).join(", "), person.lastTalkedOn ? lastTalkedLabel(person.contact.daysSince) : null].filter(Boolean).join(" · ")
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          haptic("select")
          setOpen((v) => !v)
        }}
        aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Avatar name={person.name} photoFileId={person.photoFileId} />
        <span className="grid min-w-0 flex-1">
          <span className="text-body-strong truncate">{person.name}</span>
          {meta && <span className="text-caption truncate text-muted-foreground">{meta}</span>}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-enter)", open && "rotate-180")} />
      </button>
      <Collapse open={open} className="px-3 pb-3">
        <PersonCard id={person.id} today={today} />
      </Collapse>
    </li>
  )
}

/** How to reach someone (each contact a link: call, write, the profile), their birthday, the last talk. */
function PersonCard({ id, today }: { id: string; today: string }) {
  const [person, setPerson] = useState<PersonDetail | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void personCard({ id })
      .catch(() => ({ ok: false as const, error: "They didn't load. Try again." }))
      .then((result) => {
        if (!live) return
        if (result.ok) setPerson(result.value)
        else setError(result.error)
      })
    return () => {
      live = false
    }
  }, [id])

  if (error) return <p className="text-small rounded-lg bg-track px-3 py-2.5 text-destructive">{error}</p>
  if (!person) {
    return (
      <div className="grid gap-2 rounded-lg bg-track p-3" aria-hidden>
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    )
  }

  return <PersonDetails person={person} today={today} />
}

function PersonDetails({ person, today }: { person: PersonDetail; today: string }) {
  const [talking, setTalking] = useState(false)
  const due = dueLabel(person.contact, today)
  return (
    <div className="grid gap-2 rounded-lg bg-track p-2">
      {person.contacts.length > 0 ? (
        <ul className="motion-list grid gap-1" aria-label={`How to reach ${person.name}`}>
          {person.contacts.map((c, i) => (
            <li key={`${c.kind}-${i}`}>
              <ContactLink kind={c.kind} value={c.value} label={c.label} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-small px-1.5 py-1 text-muted-foreground">No contact details yet: add them in the full app.</p>
      )}
      <p className="text-caption px-1.5 text-muted-foreground">
        {person.birthday && <>🎂 {formatBirthday(person.birthday)} · </>}
        {lastTalkedLabel(person.contact.daysSince)}
        {due && ` · ${due}`}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 px-1.5">
        <OpenFullApp href={`/app/people/${person.id}`} label="Open in anwar.os" />
        {!talking && <TalkedButton name={person.name} onClick={() => setTalking(true)} />}
      </div>
      {talking && <TalkForm person={person} onClose={() => setTalking(false)} />}
    </div>
  )
}

function ContactLink({ kind, value, label }: { kind: PersonDetail["contacts"][number]["kind"]; value: string; label: string }) {
  const href = contactHref({ kind, value })
  const body = (
    <>
      <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-background/70 text-base">
        {contactEmoji[kind]}
      </span>
      <span className="grid min-w-0 flex-1">
        <span className="text-body truncate">{value}</span>
        <span className="text-caption truncate text-muted-foreground">{label || contactKindLabels[kind]}</span>
      </span>
      {href && isWebLink(href) && <ExternalLink className="size-3.5 shrink-0 text-muted-foreground" />}
    </>
  )
  const className = "flex min-h-12 items-center gap-3 rounded-lg px-1.5 py-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
  if (!href) return <div className={cn(className, "select-text")}>{body}</div>
  if (isWebLink(href)) {
    return (
      <OutboundLink href={href} className={cn(className, "hover:bg-background/50")}>
        {body}
      </OutboundLink>
    )
  }
  // tel: and mailto: open the phone's own app.
  return (
    <a href={href} onClick={() => haptic("light")} className={cn(className, "hover:bg-background/50")}>
      {body}
    </a>
  )
}

function BirthdayCard({ person, today }: { person: BirthdayPerson; today: string }) {
  const [open, setOpen] = useState(false)
  const next = person.nextBirthday
  const soon = next.daysLeft <= 3
  return (
    <li className="glass grid gap-1 rounded-xl p-1.5">
      <button
        type="button"
        onClick={() => {
          haptic("select")
          setOpen((v) => !v)
        }}
        aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-3 rounded-lg px-1.5 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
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
          </span>
        </span>
        <span
          className={cn(
            "text-small shrink-0 rounded-full px-2 py-0.5 tabular-nums",
            soon ? "bg-accent-500/15 font-medium text-text-accent" : "text-muted-foreground",
          )}
        >
          {birthdayWhen(next.daysLeft)}
        </span>
      </button>
      {person.gifts.length > 0 && (
        <ul className="motion-list grid gap-1 px-1.5 pb-1" aria-label={`Gift ideas for ${person.name}`}>
          {person.gifts.map((gift) => (
            <li key={gift.id}>
              <GiftRow gift={gift} />
            </li>
          ))}
        </ul>
      )}
      {open && (
        <div className="px-1.5 pb-1.5">
          <PersonCard id={person.id} today={today} />
        </div>
      )}
    </li>
  )
}

function GiftRow({ gift }: { gift: GiftIdea }) {
  const body = (
    <>
      <Gift className="size-4 shrink-0 text-text-accent" />
      <span className="text-small min-w-0 flex-1 break-words">{gift.idea}</span>
      {gift.price && <span className="text-caption shrink-0 text-muted-foreground tabular-nums">{formatMoney(gift.price.minor, gift.price.currency)}</span>}
      {gift.url && <ExternalLink className="size-3.5 shrink-0 text-text-accent" />}
    </>
  )
  const className = "flex min-h-11 items-center gap-2.5 rounded-lg bg-track px-2.5 py-1.5"
  if (!gift.url) return <div className={className}>{body}</div>
  return (
    <OutboundLink
      href={gift.url}
      aria-label={`${gift.idea}, open the shop`}
      className={cn(className, "outline-none hover:text-text-accent focus-visible:ring-3 focus-visible:ring-ring/50")}
    >
      {body}
    </OutboundLink>
  )
}

function CatchUpRow({ person, today }: { person: PersonItem; today: string }) {
  const [open, setOpen] = useState(false)
  const [talking, setTalking] = useState(false)
  return (
    <li className="grid gap-1 px-1.5 py-1.5">
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            haptic("select")
            setOpen((v) => !v)
          }}
          aria-expanded={open}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-lg px-1.5 py-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Avatar name={person.name} photoFileId={person.photoFileId} />
          <span className="grid min-w-0 flex-1">
            <span className="text-body-strong truncate">{person.name}</span>
            <span className="text-caption text-muted-foreground">
              {lastTalkedLabel(person.contact.daysSince)}
              {person.contactEveryDays && ` · ${cadenceLabel(person.contactEveryDays)}`}
            </span>
          </span>
        </button>
        {!talking && <TalkedButton name={person.name} onClick={() => setTalking(true)} />}
      </div>
      {talking && <TalkForm person={person} onClose={() => setTalking(false)} />}
      {open && (
        <div className="px-1.5 pb-1">
          <PersonCard id={person.id} today={today} />
        </div>
      )}
    </li>
  )
}

/** 💬 Talked: opens the one-line note under the row. */
function TalkedButton({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        haptic("select")
        onClick()
      }}
      aria-label={`Talked with ${name}`}
      className="text-small inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-track px-3 font-semibold text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChatsCircle className="size-4 text-text-accent" />
      Talked
    </button>
  )
}

/**
 * Logs a talk with an optional one-line note through the people module
 * (logTalk), with Undo (deleteInteraction) in the toast. The cadence starts
 * over, so the person leaves "Time to catch up" when the page refreshes.
 */
function TalkForm({ person, onClose }: { person: Pick<PersonItem, "id" | "name">; onClose: () => void }) {
  const [note, setNote] = useState("")
  const [pending, start] = useTransition()
  const name = firstName(person.name)

  function save(event: FormEvent) {
    event.preventDefault()
    if (pending) return
    start(async () => {
      const result = await logTalk({ id: person.id, note: note.trim() }).catch(() => ({ ok: false as const, error: "That wasn't logged. Try again." }))
      if (!result.ok) {
        haptic("error")
        toast.error(result.error)
        return
      }
      haptic("success")
      onClose()
      if (!result.value.added) return void toast.success(`Already logged today with ${name}`)
      const entry = result.value.interaction.id
      toast.success(`Talked with ${name} today`, {
        action: {
          label: "Undo",
          onClick: async () => {
            const undone = await deleteInteraction({ id: entry })
            if (!undone.ok) toast.error(undone.error)
          },
        },
      })
    })
  }

  return (
    <form onSubmit={save} className="grid gap-2 rounded-lg bg-track p-2" aria-label={`Log a talk with ${person.name}`}>
      <label htmlFor={`talk-${person.id}`} className="sr-only">
        A line about it (optional)
      </label>
      <input
        id={`talk-${person.id}`}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder="A line about it (optional)"
        maxLength={280}
        enterKeyHint="done"
        autoComplete="off"
        autoFocus
        className={cn(fieldClass, "h-11 text-base md:h-11 md:text-base")}
      />
      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={pending}
          className="text-small inline-flex h-11 items-center rounded-lg px-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={pending}
          className="text-small inline-flex h-11 items-center gap-1.5 rounded-lg bg-primary px-4 font-semibold text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"
        >
          {pending ? <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" /> : <ChatsCircle className="size-4" />}
          Talked with {name}
        </button>
      </div>
    </form>
  )
}
