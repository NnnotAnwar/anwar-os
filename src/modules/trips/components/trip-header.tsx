"use client"

import { useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, CalendarDays, Camera, MapPin, Pencil, Trash2, X } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { rawHref } from "@/modules/files/lib/links"
import { formatRange, lengthLabel } from "../lib/dates"
import type { TripDetail } from "../schema"
import { deleteTrip, setCover } from "../server-actions"
import { destinationsLine, StatusChip } from "./bits"
import { uploadToTrip } from "./upload"

const SECTIONS = [
  { id: "plan", label: "Plan" },
  { id: "tickets", label: "Tickets" },
  { id: "documents", label: "Documents" },
  { id: "packing", label: "Packing" },
  { id: "budget", label: "Budget" },
  { id: "weather", label: "Weather" },
]

/** The top of a trip's page: back, edit, delete, the cover, name, dates, status, and jumps to the sections. */
export function TripHeader({ trip }: { trip: TripDetail }) {
  const router = useRouter()
  const coverInput = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [, start] = useTransition()
  const places = destinationsLine(trip.destinations)

  function remove() {
    const id = trip.id
    removeWithUndo({
      message: `“${trip.name}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/trips", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/trips/${id}`)
      },
      commit: () => deleteTrip({ id }),
    })
  }

  async function changeCover(file: File) {
    if (!file.type.startsWith("image/") || file.type === "image/svg+xml") return void toast.error("The cover has to be a photo (JPEG, PNG, WebP or HEIC).")
    setUploading(true)
    try {
      const uploaded = await uploadToTrip(trip.id, file, { attach: false })
      const result = await setCover({ id: trip.id, fileId: uploaded.id })
      if (!result.ok) toast.error(result.error)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The upload failed.")
    } finally {
      setUploading(false)
    }
  }

  function clearCover() {
    start(async () => {
      const result = await safeAction(() => setCover({ id: trip.id, fileId: null }))
      if (!result.ok) toast.error(result.error)
    })
  }

  return (
    <>
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/trips" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}>
          <ArrowLeft />
          Trips
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link
            href={`/app/trips/${trip.id}/edit`}
            transitionTypes={NAV_FORWARD}
            className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}
          >
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete trip">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className="glass grid overflow-hidden rounded-xl [--glass-shadow:var(--shadow-glass-lg)]" aria-labelledby="trip-name">
        {trip.coverFileId && (
          <div className="relative aspect-[16/7] bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element -- a private Files picture behind a session-checked redirect */}
            <img src={rawHref(trip.coverFileId, "inline")} alt="" className="size-full object-cover" />
            <Button
              type="button"
              variant="secondary"
              size="icon"
              className="absolute top-2 right-2 size-11 rounded-full bg-background/70 backdrop-blur md:size-9"
              onClick={clearCover}
              aria-label="Remove the cover"
            >
              <X />
            </Button>
          </div>
        )}
        <div className="grid gap-3 p-4 md:p-6">
          <div className="flex items-start gap-3">
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="text-eyebrow text-text-accent">{trip.countdown}</p>
              <h1 id="trip-name" className="text-greeting wrap-anywhere">
                {trip.name}
              </h1>
            </div>
            <StatusChip status={trip.status} className="mt-1" />
          </div>
          <p className="text-meta flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
            <span className="flex items-center gap-1.5 tabular-nums">
              <CalendarDays className="size-4 shrink-0" />
              {formatRange(trip.startsOn, trip.endsOn)} · {lengthLabel(trip.startsOn, trip.endsOn)}
            </span>
            {places && (
              <span className="flex min-w-0 items-center gap-1.5">
                <MapPin className="size-4 shrink-0" />
                <span className="break-words">{places}</span>
              </span>
            )}
          </p>
          {trip.notes && <p className="text-body whitespace-pre-line wrap-anywhere">{trip.notes}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={coverInput}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/gif"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void changeCover(file)
              }}
            />
            <Button type="button" variant="outline" size="sm" className="h-11 md:h-8" onClick={() => coverInput.current?.click()} disabled={uploading}>
              <Camera />
              {uploading ? "Uploading…" : trip.coverFileId ? "Change cover" : "Add a cover photo"}
            </Button>
          </div>
        </div>
      </section>

      <nav aria-label="Sections" className="-mx-3 overflow-x-auto px-3 [scrollbar-width:none] md:mx-0 md:px-0">
        <ul className="flex gap-1.5">
          {SECTIONS.map((s) => (
            <li key={s.id}>
              <a
                href={`#${s.id}`}
                className="text-small flex h-11 items-center rounded-full border border-field-border bg-field px-3.5 whitespace-nowrap text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:h-8"
              >
                {s.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  )
}
