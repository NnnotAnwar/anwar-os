import { SuitcaseRolling } from "@/components/icons"
import { cn } from "@/lib/utils"
import { rawHref } from "@/modules/files/lib/links"
import { statusLabels } from "../lib/status"
import type { TripDestination, TripStatus } from "../schema"

// Small pieces shared by the list, the trip page and the form.

// The type style sits outside cn(): tailwind-merge reads `text-caption` as a
// text colour and would drop it next to the tone's colour.
const pill = "inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap"

export function StatusChip({ status, className }: { status: TripStatus; className?: string }) {
  return (
    <span
      className={`text-caption ${cn(
        pill,
        status === "planned" && "bg-secondary text-text-accent",
        status === "ongoing" && "bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300",
        status === "done" && "bg-track text-muted-foreground",
        className,
      )}`}
    >
      {statusLabels[status]}
    </span>
  )
}

/** The cover picture, or the suitcase on the accent tint. */
export function TripThumb({ coverFileId, className }: { coverFileId: string | null; className?: string }) {
  if (coverFileId) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a private Files picture behind a session-checked redirect
      <img src={rawHref(coverFileId, "inline")} alt="" loading="lazy" className={cn("size-12 shrink-0 rounded-lg bg-muted object-cover", className)} />
    )
  }
  return (
    <span aria-hidden className={cn("flex size-12 shrink-0 items-center justify-center rounded-lg bg-secondary text-text-accent", className)}>
      <SuitcaseRolling className="size-6" />
    </span>
  )
}

/** "Lisbon · Porto". */
export const destinationsLine = (destinations: TripDestination[]) => destinations.map((d) => d.name).join(" · ")

/** A thin progress bar: `value` of `max`. */
export function Meter({ value, max, tone = "accent", label }: { value: number; max: number; tone?: "accent" | "warn" | "bad"; label: string }) {
  const percent = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <div
      className="h-1.5 overflow-hidden rounded-full bg-track"
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width]",
          tone === "accent" && "bg-primary",
          tone === "warn" && "bg-warning-text",
          tone === "bad" && "bg-destructive",
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}

/** A section of the trip page: a glass card with an id to jump to and a heading. */
export function Section({
  id,
  title,
  icon: Icon,
  aside,
  children,
}: {
  id: string
  title: string
  icon: React.ComponentType<{ className?: string }>
  aside?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="glass grid min-w-0 scroll-mt-28 gap-4 rounded-xl p-4 md:p-6">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 id={`${id}-title`} className="text-card-title flex items-center gap-2">
          <Icon className="size-5 text-text-accent" />
          {title}
        </h2>
        {aside && <div className="ml-auto flex items-center gap-1">{aside}</div>}
      </div>
      {children}
    </section>
  )
}
