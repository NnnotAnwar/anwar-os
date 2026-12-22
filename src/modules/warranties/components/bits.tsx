import { ShieldCheck, ShieldWarning, type AppIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { StatusTone, WarrantyStatus } from "../lib/status"

// Small pieces shared by the list, the purchase page and the form.

const TONE_ICON: Record<StatusTone, AppIcon> = {
  active: ShieldCheck,
  ending: ShieldWarning,
  expired: ShieldWarning,
  claimed: ShieldCheck,
}

/** The shield on a tint by tone: accent under warranty, amber ending, grey expired or claimed. */
export function WarrantyIcon({ tone, className }: { tone: StatusTone; className?: string }) {
  const Icon = TONE_ICON[tone]
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        tone === "ending" ? "bg-warning-surface text-warning-text" : tone === "active" ? "bg-secondary text-text-accent" : "bg-track text-muted-foreground",
        className,
      )}
    >
      <Icon className="size-5" />
    </span>
  )
}

// The type style sits outside cn(): tailwind-merge reads `text-caption` as a
// text colour and would drop it next to the tone's colour.
const pill = "inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap tabular-nums"

export function StatusChip({ status, className }: { status: Pick<WarrantyStatus, "tone" | "label">; className?: string }) {
  return (
    <span
      className={`text-caption ${cn(
        pill,
        status.tone === "active" && "bg-secondary text-text-accent",
        status.tone === "ending" && "bg-warning-surface font-semibold text-warning-text",
        (status.tone === "expired" || status.tone === "claimed") && "bg-track text-muted-foreground",
        className,
      )}`}
    >
      {status.label}
    </span>
  )
}
