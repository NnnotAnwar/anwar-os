"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Archive, ArrowLeft, ArrowUpRight, Check, Pencil, Refresh, RotateCcw, Storefront, Trash2, Truck } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { dayLabel, relativeDay, untilLabel } from "../lib/dates"
import { pickupSoon } from "../lib/summary"
import type { ParcelDetail, ParcelEvent } from "../schema"
import { archiveParcel, deleteParcel, refreshParcel, setParcelStatus, unarchiveParcel } from "../server-actions"
import { StatusChip, StatusIcon } from "./bits"

const actionButton = "h-11 md:h-9"

/** One parcel: where it is, the carrier's page, the owner's own steps (Arrived, Picked up), and its history. */
export function ParcelView({ parcel, checkedLabel }: { parcel: ParcelDetail; checkedLabel: string | null }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const archived = Boolean(parcel.archivedAt)
  const finished = parcel.status === "delivered" || parcel.status === "returned"
  const today = parcel.today

  function run(fn: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string) {
    start(async () => {
      const result = await safeAction(fn)
      if (!result.ok) return void toast.error(result.error)
      toast.success(done)
    })
  }

  function remove() {
    const id = parcel.id
    removeWithUndo({
      message: `“${parcel.title}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/parcels", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/parcels/${id}`)
      },
      commit: () => deleteParcel({ id }),
    })
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/parcels" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}>
          <ArrowLeft />
          Parcels
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link href={`/app/parcels/${parcel.id}/edit`} transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), actionButton)}>
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete parcel">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className={cn("glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6", pending && "opacity-80")} aria-labelledby="parcel-title">
        <div className="flex items-start gap-3">
          <StatusIcon status={parcel.status} tone={parcel.tone} className="size-12" />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="text-eyebrow text-text-accent">{parcel.carrierLabel}</p>
            <h1 id="parcel-title" className="text-greeting wrap-anywhere">
              {parcel.title}
            </h1>
            {parcel.label && <p className="text-meta font-mono break-all text-muted-foreground">{parcel.numberLabel}</p>}
          </div>
        </div>

        <div className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StatusChip label={parcel.statusLabel} tone={parcel.tone} />
            {archived && <span className="text-caption text-muted-foreground">Archived</span>}
          </div>
          {parcel.statusText && <p className="text-body break-words text-muted-foreground">{parcel.statusText}</p>}
        </div>

        {(parcel.pickupPoint || parcel.pickupUntil || parcel.expectedOn) && (
          <dl className="grid grid-cols-1 gap-3 border-t border-hairline pt-4 min-[400px]:grid-cols-2">
            {parcel.pickupPoint && (
              <div className="grid gap-0.5">
                <dt className="text-caption text-muted-foreground">Pickup point</dt>
                <dd className="text-body-strong break-words">{parcel.pickupPoint}</dd>
              </div>
            )}
            {parcel.pickupUntil && (
              <div className="grid gap-0.5">
                <dt className="text-caption text-muted-foreground">Pick up by</dt>
                <dd className={cn("text-body tabular-nums", pickupSoon(parcel, today) && "font-semibold text-warning-text")}>
                  {dayLabel(parcel.pickupUntil, today)}
                  {parcel.status === "ready_for_pickup" && <span className="text-muted-foreground"> · {untilLabel(parcel.pickupUntil, today).replace(/^until /, "")}</span>}
                </dd>
              </div>
            )}
            {parcel.expectedOn && !finished && (
              <div className="grid gap-0.5">
                <dt className="text-caption text-muted-foreground">Expected</dt>
                <dd className="text-body">{relativeDay(parcel.expectedOn, today)}</dd>
              </div>
            )}
          </dl>
        )}

        <div className="grid gap-2 border-t border-hairline pt-4">
          <div className="flex flex-wrap gap-2">
            {parcel.trackUrl && (
              <a
                href={parcel.trackUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: parcel.auto || parcel.status === "ready_for_pickup" ? "outline" : "default", size: "lg" }), actionButton)}
              >
                <ArrowUpRight />
                Track on {parcel.carrierLabel}
              </a>
            )}
            {!archived && parcel.status !== "delivered" && (
              <Button
                type="button"
                size="lg"
                variant={parcel.status === "ready_for_pickup" ? "default" : "ghost"}
                className={actionButton}
                disabled={pending}
                onClick={() => run(() => setParcelStatus({ id: parcel.id, status: "delivered" }), "Picked up · archived")}
              >
                <Check />
                Picked up
              </Button>
            )}
            {!archived && !finished && parcel.status !== "ready_for_pickup" && (
              <Button
                type="button"
                size="lg"
                variant="ghost"
                className={actionButton}
                disabled={pending}
                onClick={() => run(() => setParcelStatus({ id: parcel.id, status: "ready_for_pickup" }), "Marked as arrived")}
              >
                <Storefront />
                Arrived
              </Button>
            )}
            {!archived && parcel.status === "pending" && !parcel.auto && (
              <Button
                type="button"
                size="lg"
                variant="ghost"
                className={actionButton}
                disabled={pending}
                onClick={() => run(() => setParcelStatus({ id: parcel.id, status: "in_transit" }), "Marked as on the way")}
              >
                <Truck />
                On the way
              </Button>
            )}
            {parcel.source && !archived && !finished && (
              <Button type="button" size="lg" variant="ghost" className={actionButton} disabled={pending} onClick={() => run(() => refreshParcel({ id: parcel.id }), "Checked")}>
                <Refresh />
                Check now
              </Button>
            )}
            {archived ? (
              <Button type="button" size="lg" variant="ghost" className={actionButton} disabled={pending} onClick={() => run(() => unarchiveParcel({ id: parcel.id }), "Back in the list")}>
                <RotateCcw />
                Unarchive
              </Button>
            ) : (
              <Button type="button" size="lg" variant="ghost" className={actionButton} disabled={pending} onClick={() => run(() => archiveParcel({ id: parcel.id }), "Archived")}>
                <Archive />
                Archive
              </Button>
            )}
          </div>
          <TrackingNote parcel={parcel} checkedLabel={checkedLabel} />
        </div>
      </section>

      <History events={parcel.events} today={today} byHand={!parcel.source} />
    </article>
  )
}

/** How the status is kept up to date, and why not when a check failed. */
function TrackingNote({ parcel, checkedLabel }: { parcel: ParcelDetail; checkedLabel: string | null }) {
  if (!parcel.source) return <p className="text-caption text-muted-foreground">Tracked by hand. {parcel.manualReason}</p>
  return (
    <div className="grid gap-1">
      {parcel.checkError && (
        <p role="status" className="text-caption text-warning-text">
          {parcel.checkError}
        </p>
      )}
      <p className="text-caption text-muted-foreground">
        From {parcel.source}
        {checkedLabel ? ` · checked ${checkedLabel}` : ""}
        {parcel.auto ? " · checked again by itself, with a Telegram message when it changes" : parcel.archivedAt || parcel.status === "delivered" ? "" : " · no longer checked by itself (30 days)"}
        .
      </p>
    </div>
  )
}

function History({ events, today, byHand }: { events: ParcelEvent[]; today: string; byHand: boolean }) {
  return (
    <section className="glass grid gap-3 rounded-xl p-4 md:p-6" aria-labelledby="history-title">
      <h2 id="history-title" className="text-card-title">
        History
      </h2>
      {events.length === 0 ? (
        <p className="text-meta text-muted-foreground">
          {byHand ? "Nothing yet. Arrived and Picked up show here when you mark them." : "Nothing yet. Carriers often show a parcel only once the sender hands it over."}
        </p>
      ) : (
        <ol className="motion-list grid gap-0">
          {events.map((ev, i) => (
            <li key={ev.id} className="relative grid grid-cols-[auto_1fr] gap-x-3 pb-4 last:pb-0">
              <span aria-hidden className="relative flex w-3 justify-center">
                <span className={cn("mt-1.5 size-2.5 rounded-full", i === 0 ? "bg-accent-500" : "bg-track ring-1 ring-hairline")} />
                {i < events.length - 1 && <span className="absolute top-5 bottom-[-0.25rem] w-px bg-hairline" />}
              </span>
              <div className="grid min-w-0 gap-0.5">
                <p className={cn("text-body break-words", i === 0 ? "text-foreground" : "text-muted-foreground")}>
                  {ev.source === "manual" ? `${ev.text} (you)` : ev.text}
                </p>
                <p className="text-caption text-muted-foreground tabular-nums">
                  {dayLabel(ev.day, today)}
                  {ev.time ? ` · ${ev.time}` : ""}
                  {ev.location ? ` · ${ev.location}` : ""}
                </p>
              </div>
            </li>
          ))}
        </ol>
      )}
      {events.some((ev) => ev.source === "carrier") && <p className="text-caption text-muted-foreground">Days and times as the carrier gives them.</p>}
    </section>
  )
}
