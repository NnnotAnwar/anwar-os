"use client"

import { useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { ArrowUpRight, Check } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { cardLine, pickupSoon } from "../lib/summary"
import type { Parcel } from "../schema"
import { setParcelStatus } from "../server-actions"
import { StatusChip, StatusIcon } from "./bits"

/** One parcel: opens its page; ✓ Picked up in one tap when it waits at a point, ↗ the carrier's page. */
export function ParcelRow({ parcel, today }: { parcel: Parcel; today: string }) {
  const [pending, start] = useTransition()
  const archived = Boolean(parcel.archivedAt)
  const line = cardLine(parcel, today)
  const where = parcel.label ? `${parcel.carrierLabel} · ${parcel.numberLabel}` : parcel.carrierLabel

  function pickedUp() {
    start(async () => {
      const result = await safeAction(() => setParcelStatus({ id: parcel.id, status: "delivered" }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`${parcel.title}: picked up · archived`)
    })
  }

  return (
    <li className={cn("glass flex min-h-16 items-center gap-1 rounded-xl p-1.5 pl-3 md:gap-2 md:pl-4", pending && "opacity-70")}>
      <Link
        href={`/app/parcels/${parcel.id}`}
        transitionTypes={NAV_FORWARD}
        className="press -my-1.5 -ml-3 flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:-ml-4 md:pl-4"
      >
        <StatusIcon status={parcel.status} tone={parcel.tone} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong truncate">{parcel.title}</span>
          <span className={cn("text-caption line-clamp-2", pickupSoon(parcel, today) ? "text-warning-text" : "text-muted-foreground")}>{line}</span>
          <span className="text-caption truncate text-muted-foreground tabular-nums">{where}</span>
        </span>
        <StatusChip label={parcel.statusLabel} tone={parcel.tone} className="max-sm:hidden" />
      </Link>
      {!archived && parcel.status === "ready_for_pickup" && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9"
          onClick={pickedUp}
          disabled={pending}
          aria-label={`Mark ${parcel.title} picked up`}
          title="Picked up"
        >
          <Check />
        </Button>
      )}
      {parcel.trackUrl && (
        <a
          href={parcel.trackUrl}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Track ${parcel.title} on ${parcel.carrierLabel}'s site`}
          title={`Track on ${parcel.carrierLabel}'s site`}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9"
        >
          <ArrowUpRight className="size-4" />
        </a>
      )}
    </li>
  )
}
