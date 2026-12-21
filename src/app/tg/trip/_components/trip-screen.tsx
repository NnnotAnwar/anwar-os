"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Backpack, Check, Copy, ExternalLink, Loader2Icon, MapPin, Ticket, TriangleAlertIcon } from "@/components/icons"
import { OutboundLink } from "@/components/telegram/outbound-link"
import { haptic, useWebApp } from "@/components/telegram/web-app"
import { cn } from "@/lib/utils"
import { ItemIcon } from "@/modules/files/components/file-type-icon"
import { rawHref } from "@/modules/files/lib/links"
import { formatBytes } from "@/modules/files/lib/validation"
import { KindIcon } from "@/modules/trips/components/kind-icon"
import { formatDay, formatRange } from "@/modules/trips/lib/dates"
import { itemsOn, timeLabel } from "@/modules/trips/lib/itinerary"
import type { AttachedFile, PackingItem, TripDetail } from "@/modules/trips/schema"
import { setPacked } from "@/modules/trips/server-actions"
import { Empty, Section } from "../../today/_components/bits"
import { ticketLink } from "../_lib/actions"
import { dayHeading, focusDay, mapsHref, packingOpen, ticketsFor } from "../_lib/trip"

export type TripChoice = { id: string; name: string; countdown: string }

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * The Trip Mini App: the trip under way (or the next one), its day ("Day 3 of
 * 8"), that day's plan with maps and booking references, the tickets, the
 * packing list (open by itself the day before and on the first day) and the
 * documents check's warnings. Everything comes from the trips module; ticks
 * go through its setPacked action.
 */
export function TripScreen({ trip, choices }: { trip: TripDetail; choices: TripChoice[] }) {
  const day = focusDay(trip, trip.today)
  const plan = itemsOn(trip.items, day)
  const tickets = ticketsFor(trip.files, plan, day)
  const warnings = trip.documents.documents.filter((d) => d.tone !== "ok")

  return (
    <div className="grid gap-5">
      {choices.length > 1 && <Switcher choices={choices} current={trip.id} />}

      <header className="glass grid gap-1 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)]">
        <p className="text-eyebrow text-text-accent tabular-nums">{capitalize(trip.countdown)}</p>
        <h2 className="font-display text-2xl leading-tight font-bold tracking-[-0.02em] break-words">{trip.name}</h2>
        <p className="text-small text-muted-foreground tabular-nums">
          {formatRange(trip.startsOn, trip.endsOn)}
          {trip.destinations.length > 0 && ` · ${trip.destinations.map((d) => d.name).join(" · ")}`}
        </p>
        {warnings.length > 0 && (
          <ul className="mt-2 grid gap-1.5" aria-label="Documents">
            {warnings.map((doc) => (
              <li
                key={doc.id}
                className={cn(
                  "text-small flex items-start gap-2 rounded-lg px-2.5 py-2",
                  doc.tone === "bad" ? "bg-error-surface text-destructive" : "bg-warning-surface text-warning-text",
                )}
              >
                <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
                <span>
                  <span className="font-semibold">{doc.name}:</span> {doc.message}
                </span>
              </li>
            ))}
          </ul>
        )}
      </header>

      <Section title={`${dayHeading(day, trip.today)} · ${formatDay(day)}`} meta={plan.length || undefined}>
        {plan.length === 0 ? (
          <Empty>Nothing on the plan for this day.</Empty>
        ) : (
          <ul className="glass divide-y divide-border/60 rounded-xl">
            {plan.map(({ item, ending }) => (
              <PlanRow key={`${item.id}-${ending}`} item={item} ending={ending} />
            ))}
          </ul>
        )}
      </Section>

      {trip.files.length > 0 && (
        <Section title={tickets.today.length ? "Tickets for this day" : "Tickets & bookings"} meta={(tickets.today.length || tickets.rest.length) || undefined}>
          <TicketList files={tickets.today.length ? tickets.today : tickets.rest} />
          {tickets.today.length > 0 && tickets.rest.length > 0 && (
            <details className="group">
              <summary className="text-small flex h-11 cursor-pointer list-none items-center px-1 text-text-accent outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">Show the other {tickets.rest.length}</span>
                <span className="hidden group-open:inline">Other tickets</span>
              </summary>
              <TicketList files={tickets.rest} />
            </details>
          )}
        </Section>
      )}

      <Packing key={trip.id} items={trip.packingItems} open={packingOpen(trip, trip.today)} />
    </div>
  )
}

function Switcher({ choices, current }: { choices: TripChoice[]; current: string }) {
  return (
    <nav aria-label="Trips" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
      <ul className="flex w-max gap-2">
        {choices.map((c) => {
          const active = c.id === current
          return (
            <li key={c.id}>
              <Link
                href={`/tg/trip?trip=${c.id}`}
                replace
                scroll={false}
                onClick={() => !active && haptic("select")}
                aria-current={active ? "page" : undefined}
                ref={active ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
                className={cn(
                  "text-small flex h-11 max-w-[60vw] items-center gap-1.5 rounded-full border px-3.5 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                  active ? "border-primary bg-primary text-primary-foreground" : "glass border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                <span className="truncate font-semibold">{c.name}</span>
                <span className={cn("shrink-0 tabular-nums", active ? "text-primary-foreground/80" : "text-muted-foreground")}>{c.countdown}</span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

function PlanRow({ item, ending }: { item: TripDetail["items"][number]; ending: boolean }) {
  const time = ending ? item.endTime : timeLabel(item)
  const title = ending ? (item.kind === "stay" ? `Check-out: ${item.title}` : `Ends: ${item.title}`) : item.title
  return (
    <li className="grid gap-1.5 px-3 py-3">
      <div className="flex items-start gap-3">
        <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-text-accent">
          <KindIcon kind={item.kind} className="size-4" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          {time && <p className="text-caption font-semibold text-text-accent tabular-nums">{time}</p>}
          <p className="text-body-strong break-words">{title}</p>
          {item.notes && !ending && <p className="text-caption line-clamp-2 whitespace-pre-line text-muted-foreground">{item.notes}</p>}
        </div>
      </div>
      {(item.address || item.bookingRef || item.url) && (
        <div className="flex flex-wrap gap-1.5 pl-11">
          {item.address && (
            <OutboundLink
              href={mapsHref(item.address)}
              aria-label={`${item.address}, open in maps`}
              className="text-small flex min-h-11 max-w-full items-center gap-1.5 rounded-lg bg-track px-2.5 py-1.5 text-left text-foreground outline-none hover:text-text-accent focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <MapPin className="size-4 shrink-0 text-text-accent" />
              <span className="min-w-0 break-words">{item.address}</span>
            </OutboundLink>
          )}
          {item.bookingRef && <CopyRef value={item.bookingRef} />}
          {item.url && (
            <OutboundLink
              href={item.url}
              className="text-small flex h-11 items-center gap-1.5 rounded-lg bg-track px-2.5 text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Booking
              <ExternalLink className="size-3.5" />
            </OutboundLink>
          )}
        </div>
      )}
    </li>
  )
}

/** Copies text: the Clipboard API, or a selected field and execCommand where a webview lacks it. */
async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const field = document.createElement("textarea")
    field.value = text
    field.setAttribute("readonly", "")
    field.style.position = "fixed"
    field.style.opacity = "0"
    document.body.append(field)
    field.select()
    const ok = document.execCommand("copy")
    field.remove()
    return ok
  }
}

function CopyRef({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        if (await copyText(value)) {
          haptic("success")
          setCopied(true)
          toast.success(`Copied ${value}`)
          setTimeout(() => setCopied(false), 1500)
        } else {
          haptic("error")
          toast.error("Couldn't copy. Press and hold the reference to copy it.")
        }
      }}
      aria-label={`Booking reference ${value}, copy`}
      className="text-small flex h-11 items-center gap-1.5 rounded-lg bg-track px-2.5 outline-none hover:text-text-accent focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="text-muted-foreground">Ref</span>
      <span className="font-mono font-semibold select-all">{value}</span>
      {copied ? <Check className="size-4 text-text-accent" /> : <Copy className="size-4 text-muted-foreground" />}
    </button>
  )
}

function TicketList({ files }: { files: AttachedFile[] }) {
  return (
    <ul className="glass divide-y divide-border/60 rounded-xl" aria-label="Tickets">
      {files.map((file) => (
        <li key={file.id}>
          <TicketRow file={file} />
        </li>
      ))}
    </ul>
  )
}

/**
 * Opens a ticket. In a browser the session-checked raw route does it; inside
 * Telegram the files module's presigned URL goes to openLink, because the
 * system viewer it opens has no session.
 */
function TicketRow({ file }: { file: AttachedFile }) {
  const app = useWebApp()
  const [pending, start] = useTransition()

  function open() {
    haptic("light")
    if (!app) {
      window.open(rawHref(file.id, "inline"), "_blank", "noopener")
      return
    }
    start(async () => {
      const result = await ticketLink({ fileId: file.id }).catch(() => ({ ok: false as const, error: "The ticket didn't open. Try again." }))
      if (!result.ok) {
        haptic("error")
        toast.error(result.error)
        return
      }
      app.openLink(result.url)
    })
  }

  return (
    <button
      type="button"
      onClick={open}
      disabled={pending}
      aria-busy={pending || undefined}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-70"
    >
      <ItemIcon item={{ kind: "file", mime: file.mime }} />
      <span className="grid min-w-0 flex-1">
        <span className="text-body truncate">{file.name}</span>
        <span className="text-caption text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>
      </span>
      {pending ? (
        <Loader2Icon className="size-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
      ) : (
        <Ticket className="size-4 shrink-0 text-text-accent" />
      )}
    </button>
  )
}

/**
 * The packing list with tap-to-tick: the tick shows at once and is saved
 * through the trips module (setPacked); a failed save puts it back.
 */
function Packing({ items, open }: { items: PackingItem[]; open: boolean }) {
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map())
  const checked = (item: PackingItem) => ticks.get(item.id) ?? item.checked
  const packed = items.filter(checked).length

  function toggle(item: PackingItem) {
    const next = !checked(item)
    haptic(next ? "success" : "light")
    setTicks((m) => new Map(m).set(item.id, next))
    void setPacked({ itemId: item.id, checked: next })
      .catch(() => ({ ok: false as const, error: "That didn't save. Try again." }))
      .then((result) => {
        if (result.ok) return
        setTicks((m) => new Map(m).set(item.id, !next))
        haptic("error")
        toast.error(result.error)
      })
  }

  if (items.length === 0) {
    if (!open) return null
    return (
      <Section title="Packing">
        <Empty>No packing list yet. Start one from a template in the full app.</Empty>
      </Section>
    )
  }

  const progress = packed === items.length ? `All packed (${items.length})` : `Packed ${packed} of ${items.length}`

  return (
    <details open={open} className="group">
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <span className="text-eyebrow flex items-center gap-1.5 text-muted-foreground">
          <Backpack className="size-4" />
          Packing
        </span>
        <span className="text-caption text-muted-foreground tabular-nums" aria-live="polite">
          {progress}
          <span className="ml-1.5 text-text-accent group-open:hidden">Show</span>
        </span>
      </summary>
      <div
        className="mt-1 mb-3 h-1.5 overflow-hidden rounded-full bg-track"
        role="progressbar"
        aria-label="Packed"
        aria-valuenow={packed}
        aria-valuemin={0}
        aria-valuemax={items.length}
      >
        <div className="h-full rounded-full bg-primary transition-[width] motion-reduce:transition-none" style={{ width: `${(packed / items.length) * 100}%` }} />
      </div>
      <ul className="glass divide-y divide-border/60 rounded-xl">
        {items.map((item) => {
          const on = checked(item)
          return (
            <li key={item.id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => toggle(item)}
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span
                  aria-hidden
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-md border-2 transition-colors motion-reduce:transition-none",
                    on ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/45",
                  )}
                >
                  {on && <Check className="size-3.5" />}
                </span>
                <span className={cn("text-body min-w-0 flex-1 break-words", on && "text-muted-foreground line-through decoration-muted-foreground/60")}>
                  {item.text}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
