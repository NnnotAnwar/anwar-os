"use client"

import { useState } from "react"
import { CalendarDays, ExternalLink, MapPin, Plus } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { removeWithUndo } from "@/lib/undo-toast"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { formatDay } from "../lib/dates"
import { planByDay, timeLabel, type PlanItem } from "../lib/itinerary"
import { deleteItem } from "../server-actions"
import { Section } from "./bits"
import { ItemDialog, type ItemEditor } from "./item-dialog"
import { KindIcon } from "./kind-icon"

const mapsHref = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`

/** The plan, day by day: tap an item to change it, "+" on a day to add to it. */
export function PlanSection({
  tripId,
  startsOn,
  endsOn,
  today,
  items,
}: {
  tripId: string
  startsOn: string
  endsOn: string
  today: string
  items: PlanItem[]
}) {
  const [editor, setEditor] = useState<ItemEditor | null>(null)
  useCloseOnHide(editor !== null, () => setEditor(null))
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const plan = planByDay(
    items.filter((i) => !hidden.has(i.id)),
    startsOn,
    endsOn,
  )
  const firstDay = today >= startsOn && today <= endsOn ? today : startsOn
  const empty = items.length === 0

  function remove(item: PlanItem) {
    setEditor(null)
    removeWithUndo({
      message: `“${item.title}” removed`,
      hide: () => setHidden((s) => new Set(s).add(item.id)),
      restore: () =>
        setHidden((s) => {
          const next = new Set(s)
          next.delete(item.id)
          return next
        }),
      commit: () => deleteItem({ id: item.id }),
    })
  }

  return (
    <Section
      id="plan"
      title="Plan"
      icon={CalendarDays}
      aside={
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setEditor({ mode: "new", day: firstDay })}>
          <Plus />
          Add
        </Button>
      }
    >
      {empty && (
        <p className="text-meta text-muted-foreground">
          Flights and trains, where you stay, what you&apos;ll do: add them to their day, with times, addresses and booking references.
        </p>
      )}
      <ol className="motion-list grid gap-4">
        {plan.days.map((day) => (
          <li key={day.day} id={`plan-${day.day}`} className="grid gap-1.5">
            <div className="flex items-center gap-2">
              <h3 className={cn("text-eyebrow", day.day === today ? "text-text-accent" : "text-muted-foreground")}>
                Day {day.number} · {formatDay(day.day)}
                {day.day === today && " · Today"}
              </h3>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="ml-auto size-11 text-muted-foreground md:size-8"
                onClick={() => setEditor({ mode: "new", day: day.day })}
                aria-label={`Add to day ${day.number}`}
              >
                <Plus />
              </Button>
            </div>
            {day.items.length === 0 && day.continuing.length === 0 && !empty && <p className="text-caption text-muted-foreground">Nothing planned.</p>}
            {day.continuing.length > 0 && (
              <ul className="motion-list grid gap-1">
                {day.continuing.map((item) => (
                  <li key={item.id} className="text-caption flex items-center gap-2 text-muted-foreground">
                    <KindIcon kind={item.kind} className="size-3.5 shrink-0" />
                    <span className="truncate">
                      {item.endsOn === day.day ? `${item.kind === "stay" ? "Check-out" : "Ends"}${item.endTime ? ` ${item.endTime}` : ""}: ` : "Continuing: "}
                      {item.title}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {day.items.length > 0 && (
              <ul className="motion-list grid gap-1.5">
                {day.items.map((item) => (
                  <li key={item.id}>
                    <PlanRow item={item} onOpen={() => setEditor({ mode: "edit", item })} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ol>
      {plan.outside.length > 0 && (
        <div className="grid gap-1.5 border-t border-hairline pt-4">
          <h3 className="text-eyebrow text-warning-text">Outside the trip&apos;s dates</h3>
          <ul className="motion-list grid gap-1.5">
            {plan.outside.map((item) => (
              <li key={item.id}>
                <PlanRow item={item} onOpen={() => setEditor({ mode: "edit", item })} showDay />
              </li>
            ))}
          </ul>
        </div>
      )}
      <ItemDialog tripId={tripId} startsOn={startsOn} endsOn={endsOn} editor={editor} onClose={() => setEditor(null)} onDelete={remove} />
    </Section>
  )
}

function PlanRow({ item, onOpen, showDay = false }: { item: PlanItem; onOpen: () => void; showDay?: boolean }) {
  const time = timeLabel(item)
  const until = item.endsOn && item.endsOn !== item.day ? `until ${formatDay(item.endsOn)}${item.endTime ? ` ${item.endTime}` : ""}` : null
  return (
    <div className="flex items-start gap-1 rounded-lg bg-field">
      <button
        type="button"
        onClick={onOpen}
        className="press flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-text-accent">
          <KindIcon kind={item.kind} className="size-4" />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong break-words">{item.title}</span>
          {(time || until || showDay) && (
            <span className="text-caption text-muted-foreground tabular-nums">
              {[showDay ? formatDay(item.day) : null, time || null, until].filter(Boolean).join(" · ")}
            </span>
          )}
          {item.address && <span className="text-caption break-words text-muted-foreground">{item.address}</span>}
          {item.bookingRef && (
            <span className="text-caption text-muted-foreground">
              Booking <span className="font-mono text-foreground">{item.bookingRef}</span>
            </span>
          )}
          {item.notes && <span className="text-caption line-clamp-2 whitespace-pre-line text-muted-foreground">{item.notes}</span>}
        </span>
      </button>
      {(item.address || item.url) && (
        <div className="flex shrink-0 flex-col py-0.5 pr-0.5">
          {item.url && (
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex size-11 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
              aria-label={`Open the link for ${item.title}`}
            >
              <ExternalLink className="size-4" />
            </a>
          )}
          {item.address && (
            <a
              href={mapsHref(item.address)}
              target="_blank"
              rel="noopener noreferrer"
              className="flex size-11 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
              aria-label={`${item.address} on the map`}
            >
              <MapPin className="size-4" />
            </a>
          )}
        </div>
      )}
    </div>
  )
}
