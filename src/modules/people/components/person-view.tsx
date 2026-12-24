"use client"

import { useState, useTransition, type FormEvent, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { fieldClass } from "@/components/editor-fields"
import { ArrowLeft, ArrowUpRight, Cake, ChatsCircle, Check, Gift, Pencil, Plus, Tag, TextAlignLeft, Trash2, X } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { formatMoney, parseAmount } from "@/modules/budget/lib/money"
import { birthdayWhen, formatBirthday } from "../lib/birthdays"
import { cadenceLabel, dueLabel, isOverdue, lastTalkedLabel } from "../lib/cadence"
import { formatDay, formatWeekdayDate } from "../lib/dates"
import { contactEmoji, contactHref, contactKindLabels, isWebLink } from "../lib/reach"
import { CURRENCIES, type Gift as GiftItem, type GiftPriceWatch, type PersonDetail } from "../schema"
import { addGift, deleteGift, deleteInteraction, deletePerson, logTalk, setGiftWatch, updateGift } from "../server-actions"
import { Avatar, TagChip } from "./bits"

const selectClass =
  "text-body h-11 min-w-0 rounded-lg border border-field-border bg-field px-2 outline-none focus-visible:border-accent-500 focus-visible:ring-3 focus-visible:ring-accent-500/20 max-md:text-base md:h-9"

/**
 * One person: who they are, Talked today, how to reach them, gift ideas, notes
 * and the timeline. `extra` is what other modules show about them (Lent &
 * borrowed), placed after the gift ideas.
 */
export function PersonView({ person, giftWatches = null, extra }: { person: PersonDetail; giftWatches?: GiftPriceWatch[] | null; extra?: ReactNode }) {
  const router = useRouter()

  function remove() {
    const id = person.id
    removeWithUndo({
      message: `${person.name} deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/people", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/people/${id}`)
      },
      commit: () => deletePerson({ id }),
    })
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/people" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground max-sm:h-11")}>
          <ArrowLeft />
          People
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link
            href={`/app/people/${person.id}/edit`}
            transitionTypes={NAV_FORWARD}
            className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}
          >
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label={`Delete ${person.name}`}>
            <Trash2 />
          </Button>
        </div>
      </div>

      <Hero person={person} />
      <ReachCard person={person} />
      <GiftsCard person={person} watches={giftWatches} />
      {extra}
      {person.notes.trim() && (
        <section aria-labelledby="person-notes" className="glass grid gap-2 rounded-xl p-4 md:p-6">
          <h2 id="person-notes" className="text-card-title flex items-center gap-2">
            <TextAlignLeft className="size-4 text-text-accent" />
            Notes
          </h2>
          <p className="text-body whitespace-pre-line wrap-anywhere">{person.notes}</p>
        </section>
      )}
      <TimelineCard person={person} />
    </article>
  )
}

function Hero({ person }: { person: PersonDetail }) {
  const { today } = person
  const next = person.nextBirthday
  const due = dueLabel(person.contact, today)
  const overdue = isOverdue(person.contact)
  return (
    <section className="glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="person-name">
      <div className="flex items-center gap-4">
        <Avatar name={person.name} photoFileId={person.photoFileId} className="text-card-title size-16 md:size-20" />
        <div className="grid min-w-0 flex-1 gap-1.5">
          <h1 id="person-name" className="text-greeting wrap-anywhere">
            {person.name}
          </h1>
          {person.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {person.tags.map((tag) => (
                <TagChip key={tag} tag={tag} />
              ))}
            </div>
          )}
        </div>
      </div>

      <dl className="grid gap-3 border-t border-hairline pt-4 sm:grid-cols-2">
        <div className="grid gap-0.5">
          <dt className="text-caption flex items-center gap-1.5 text-muted-foreground">
            <Cake className="size-3.5" />
            Birthday
          </dt>
          <dd className="text-body tabular-nums">
            {person.birthday && next ? (
              <>
                <span className="text-body-strong">{formatBirthday(person.birthday)}</span>
                <span className={cn("block text-meta", next.daysLeft <= 3 ? "text-text-accent" : "text-muted-foreground")}>
                  {next.daysLeft === 0 ? "🎂 Today" : `${birthdayWhen(next.daysLeft)[0]!.toUpperCase()}${birthdayWhen(next.daysLeft).slice(1)}`}
                  {next.daysLeft > 1 && `, ${formatWeekdayDate(next.date)}`}
                  {next.age !== null && ` · turns ${next.age}`}
                </span>
              </>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </dd>
        </div>
        <div className="grid gap-0.5">
          <dt className="text-caption flex items-center gap-1.5 text-muted-foreground">
            <ChatsCircle className="size-3.5" />
            Last talked
          </dt>
          <dd className="text-body">
            <span className="text-body-strong">{person.lastTalkedOn ? formatDay(person.lastTalkedOn, today) : "—"}</span>
            <span className={cn("block text-meta", overdue ? "text-warning-text" : "text-muted-foreground")}>
              {person.lastTalkedOn ? lastTalkedLabel(person.contact.daysSince) : "Nothing logged yet"}
              {person.contactEveryDays && ` · ${cadenceLabel(person.contactEveryDays)}`}
              {due && ` · ${due}`}
            </span>
          </dd>
        </div>
      </dl>

      <TalkedForm person={person} />
    </section>
  )
}

/** Talked today in one tap; a line about it is optional. */
function TalkedForm({ person }: { person: PersonDetail }) {
  const [note, setNote] = useState("")
  const [pending, start] = useTransition()
  function submit(e: FormEvent) {
    e.preventDefault()
    start(async () => {
      const result = await safeAction(() => logTalk({ id: person.id, note }))
      if (!result.ok) return void toast.error(result.error)
      setNote("")
      if (!result.value.added) return void toast.success("Already in the timeline")
      const entry = result.value.interaction.id
      toast.success(`Talked with ${person.name} today`, {
        action: {
          label: "Undo",
          onClick: async () => {
            const undone = await safeAction(() => deleteInteraction({ id: entry }))
            if (!undone.ok) toast.error(undone.error)
          },
        },
      })
    })
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap gap-2" aria-label="Talked today">
      <Input
        value={note}
        onChange={(e) => setNote(e.target.value)}
        maxLength={280}
        placeholder="What about? (optional)"
        aria-label="One line about it (optional)"
        className="h-11 min-w-0 flex-1 basis-48 text-base md:h-9 md:text-sm"
      />
      <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending} variant={isOverdue(person.contact) ? "default" : "outline"}>
        <ChatsCircle />
        Talked today
      </Button>
    </form>
  )
}

function ReachCard({ person }: { person: PersonDetail }) {
  return (
    <section aria-labelledby="person-reach" className="glass grid gap-2 rounded-xl p-4 md:p-6">
      <h2 id="person-reach" className="text-card-title">
        How to reach {person.name.split(/\s+/)[0]}
      </h2>
      {person.contacts.length === 0 ? (
        <p className="text-meta text-muted-foreground">
          Nothing yet.{" "}
          <Link href={`/app/people/${person.id}/edit`} className="text-text-accent underline-offset-4 hover:underline">
            Add a phone, Telegram or email
          </Link>
          .
        </p>
      ) : (
        <ul className="motion-list grid gap-1 sm:grid-cols-2">
          {person.contacts.map((c, index) => {
            const href = contactHref(c)
            const body = (
              <>
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-track text-base">
                  {contactEmoji[c.kind]}
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="text-body truncate">{c.value}</span>
                  <span className="text-caption truncate text-muted-foreground">
                    {contactKindLabels[c.kind]}
                    {c.label && ` · ${c.label}`}
                  </span>
                </span>
                {href && isWebLink(href) && <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />}
              </>
            )
            const row = "flex min-h-14 items-center gap-2.5 rounded-lg bg-field px-2 py-1.5"
            return (
              <li key={`${c.kind}-${index}`}>
                {href ? (
                  <a
                    href={href}
                    {...(isWebLink(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                    className={cn(row, "press outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50")}
                  >
                    {body}
                  </a>
                ) : (
                  <div className={cn(row, "select-text")}>{body}</div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function GiftsCard({ person, watches }: { person: PersonDetail; watches: GiftPriceWatch[] | null }) {
  const ideas = person.gifts.filter((g) => !g.givenOn)
  const given = person.gifts.filter((g) => g.givenOn)
  const lastCurrency = person.gifts.find((g) => g.price)?.price?.currency ?? "CZK"
  return (
    <section aria-labelledby="person-gifts" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <h2 id="person-gifts" className="text-card-title flex items-center gap-2">
        <Gift className="size-4 text-text-accent" />
        Gift ideas
        {ideas.length > 0 && <span className="text-meta text-muted-foreground tabular-nums">{ideas.length}</span>}
      </h2>
      {ideas.length === 0 && given.length === 0 && (
        <p className="text-meta text-muted-foreground">Heard them mention something they&apos;d like? Note it here; osbot lists it before their birthday.</p>
      )}
      {ideas.length > 0 && (
        <ul className="motion-list grid gap-1">
          {ideas.map((gift) => (
            <GiftRow key={gift.id} gift={gift} today={person.today} watch={watches ? (watches.find((w) => w.giftId === gift.id) ?? null) : undefined} />
          ))}
        </ul>
      )}
      <AddGift personId={person.id} currency={lastCurrency} />
      {given.length > 0 && (
        <details className="group">
          <summary className="text-small flex min-h-11 cursor-pointer list-none items-center gap-1 text-muted-foreground md:min-h-8">
            Given · <span className="tabular-nums">{given.length}</span>
          </summary>
          <ul className="motion-list mt-1 grid gap-1">
            {given.map((gift) => (
              <GiftRow key={gift.id} gift={gift} today={person.today} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}

/**
 * `watch`: undefined = Price watch is off (no toggle); null = not watched;
 * else its watch. Only open ideas with a link can be watched.
 */
function GiftRow({ gift, today, watch }: { gift: GiftItem; today: string; watch?: GiftPriceWatch | null }) {
  const [pending, start] = useTransition()
  const watchable = watch !== undefined && !!gift.url && !gift.givenOn
  const watching = !!watch?.active
  function toggleWatch() {
    start(async () => {
      const result = await safeAction(() => setGiftWatch({ id: gift.id, on: !watching }))
      if (!result.ok) return void toast.error(result.error)
      if (!result.value.watching) toast.success("Stopped watching the price")
      else if (result.value.unavailable) toast.warning("Watching, but the price is unavailable", { description: "Check it manually from Price watch." })
      else toast.success("Watching the price", { description: "Its price here follows the shop's." })
    })
  }
  const save = (patch: Record<string, unknown>, done?: string) =>
    start(async () => {
      const result = await safeAction(() => updateGift({ id: gift.id, ...patch }))
      if (!result.ok) return void toast.error(result.error)
      if (done) toast.success(done)
    })
  function remove() {
    start(async () => {
      const result = await safeAction(() => deleteGift({ id: gift.id }))
      if (!result.ok) toast.error(result.error)
    })
  }
  return (
    <li className={cn("flex items-center gap-2 rounded-lg px-1 py-1", pending && "opacity-60")}>
      <span className="grid min-w-0 flex-1">
        <span className={cn("text-body break-words", gift.givenOn && "text-muted-foreground")}>
          {gift.url ? (
            <a href={gift.url} target="_blank" rel="noopener noreferrer" className="text-text-accent underline-offset-4 hover:underline">
              {gift.idea}
              <ArrowUpRight className="ml-0.5 inline size-3.5" />
            </a>
          ) : (
            gift.idea
          )}
        </span>
        <span className="text-caption flex flex-wrap items-center gap-x-2 text-muted-foreground tabular-nums">
          {gift.price && <span>{formatMoney(gift.price.minor, gift.price.currency)}</span>}
          {watchable && watching && watch && (
            <Link href={watch.href} className={cn("underline-offset-4 hover:underline", watch.status === "unavailable" && "text-warning-text")}>
              {watch.status === "unavailable"
                ? "Price unavailable — check manually"
                : watch.lowestLabel && watch.lowestLabel !== watch.priceLabel
                  ? `Watching · lowest ${watch.lowestLabel}`
                  : "Watching"}
            </Link>
          )}
          {watchable && (
            <button
              type="button"
              role="switch"
              aria-checked={watching}
              disabled={pending}
              onClick={toggleWatch}
              className={cn(
                // 28 px chip; on touch an invisible area reaches past it to a finger-sized target.
                "relative inline-flex h-7 items-center gap-1 rounded-md px-1.5 font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 pointer-coarse:before:absolute pointer-coarse:before:-inset-x-1 pointer-coarse:before:-inset-y-2",
                watching ? "bg-secondary text-text-accent" : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              <Tag className="size-3.5" />
              {watching ? "Stop watching" : "Watch price"}
            </button>
          )}
          {gift.givenOn && (
            <label className="flex items-center gap-1">
              Given
              <input
                type="date"
                value={gift.givenOn}
                max={today}
                onChange={(e) => e.target.value && save({ givenOn: e.target.value })}
                aria-label="Given on"
                className="h-8 rounded-md bg-transparent px-1 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:[color-scheme:dark]"
              />
            </label>
          )}
        </span>
      </span>
      {gift.givenOn ? (
        <Button type="button" variant="ghost" size="sm" className="h-11 md:h-8" disabled={pending} onClick={() => save({ givenOn: null })}>
          Not given
        </Button>
      ) : (
        <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" disabled={pending} onClick={() => save({ givenOn: today }, "Marked as given today")}>
          <Check />
          Given
        </Button>
      )}
      <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" disabled={pending} onClick={remove} aria-label={`Delete “${gift.idea}”`}>
        <X />
      </Button>
    </li>
  )
}

function AddGift({ personId, currency: initialCurrency }: { personId: string; currency: string }) {
  const [open, setOpen] = useState(false)
  const [idea, setIdea] = useState("")
  const [url, setUrl] = useState("")
  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState(initialCurrency)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  if (!open) {
    return (
      <div>
        <Button type="button" variant="ghost" className="-ml-2.5 h-11 md:h-9" onClick={() => setOpen(true)}>
          <Plus />
          Add a gift idea
        </Button>
      </div>
    )
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!idea.trim()) return setError("Describe the gift idea.")
    const parsed = amount.trim() ? parseAmount(amount) : null
    if (amount.trim() && !parsed) return setError("Enter the price as a number, e.g. 1200 or 49.90.")
    start(async () => {
      const result = await safeAction(() => addGift({ personId, idea, url: url.trim() || null, price: parsed ? { minor: parsed.minor, currency } : null }))
      if (!result.ok) return setError(result.error)
      setIdea("")
      setUrl("")
      setAmount("")
      setError(null)
      toast.success("Gift idea added")
    })
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-2 rounded-lg bg-field/60 p-3 ring-1 ring-field-border" aria-label="New gift idea">
      <Input
        value={idea}
        onChange={(e) => {
          setIdea(e.target.value)
          setError(null)
        }}
        maxLength={200}
        placeholder="The idea, e.g. a climbing chalk bag"
        aria-label="Gift idea"
        autoFocus
        className="h-11 text-base md:h-9 md:text-sm"
      />
      <Input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        maxLength={2000}
        inputMode="url"
        placeholder="Link (optional)"
        aria-label="Link (optional)"
        className="h-11 text-base md:h-9 md:text-sm"
      />
      <div className="flex gap-2">
        <Input
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          inputMode="decimal"
          placeholder="Price (optional)"
          aria-label="Price (optional)"
          className="h-11 min-w-0 flex-1 text-base tabular-nums md:h-9 md:text-sm"
        />
        <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency" className={cn(selectClass, "w-24")}>
          {[...new Set([currency, ...CURRENCIES])].map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>
      {error && (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          Add idea
        </Button>
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setOpen(false)}>
          Done
        </Button>
      </div>
    </form>
  )
}

function TimelineCard({ person }: { person: PersonDetail }) {
  const [day, setDay] = useState("")
  const [note, setNote] = useState("")
  const [adding, setAdding] = useState(false)
  const [pending, start] = useTransition()

  function logEarlier(e: FormEvent) {
    e.preventDefault()
    if (!day) return void toast.error("Pick the day you talked.")
    start(async () => {
      const result = await safeAction(() => logTalk({ id: person.id, day, note }))
      if (!result.ok) return void toast.error(result.error)
      setDay("")
      setNote("")
      setAdding(false)
    })
  }

  function remove(id: string) {
    start(async () => {
      const result = await safeAction(() => deleteInteraction({ id }))
      if (!result.ok) toast.error(result.error)
    })
  }

  return (
    <section aria-labelledby="person-timeline" className="glass grid gap-3 rounded-xl p-4 md:p-6">
      <h2 id="person-timeline" className="text-card-title flex items-center gap-2">
        <ChatsCircle className="size-4 text-text-accent" />
        Timeline
        {person.timelineTotal > 0 && <span className="text-meta text-muted-foreground tabular-nums">{person.timelineTotal}</span>}
      </h2>
      {person.timeline.length === 0 ? (
        <p className="text-meta text-muted-foreground">Each “Talked today” lands here, with its note.</p>
      ) : (
        <ol className={cn("motion-list grid gap-0.5", pending && "opacity-60")}>
          {person.timeline.map((entry) => (
            <li key={entry.id} className="group flex items-start gap-3 rounded-lg py-1">
              <span className="text-small w-20 shrink-0 pt-0.5 text-muted-foreground tabular-nums">{formatDay(entry.day, person.today)}</span>
              <span className={cn("text-body min-w-0 flex-1 break-words", !entry.note && "text-muted-foreground")}>{entry.note || "Talked"}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-my-1 size-11 shrink-0 text-muted-foreground md:size-8"
                onClick={() => remove(entry.id)}
                disabled={pending}
                aria-label={`Remove the ${formatDay(entry.day, person.today)} entry`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ol>
      )}
      {person.timelineTotal > person.timeline.length && (
        <p className="text-caption text-muted-foreground">Showing the latest {person.timeline.length} of {person.timelineTotal}.</p>
      )}
      {adding ? (
        <form onSubmit={logEarlier} className="grid gap-2 rounded-lg bg-field/60 p-3 ring-1 ring-field-border sm:grid-cols-[auto_1fr_auto]" aria-label="Log an earlier conversation">
          <input
            type="date"
            value={day}
            max={person.today}
            onChange={(e) => setDay(e.target.value)}
            aria-label="Day"
            autoFocus
            className={cn(fieldClass, "h-11 w-auto tabular-nums md:h-9 dark:[color-scheme:dark]")}
          />
          <Input
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={280}
            placeholder="What about? (optional)"
            aria-label="Note (optional)"
            className="h-11 text-base md:h-9 md:text-sm"
          />
          <div className="flex gap-2">
            <Button type="submit" className="h-11 md:h-9" disabled={pending}>
              Log
            </Button>
            <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setAdding(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div>
          <Button type="button" variant="ghost" className="-ml-2.5 h-11 md:h-9" onClick={() => setAdding(true)}>
            <Plus />
            Log an earlier conversation
          </Button>
        </div>
      )}
    </section>
  )
}
