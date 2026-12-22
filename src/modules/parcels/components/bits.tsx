import { CheckCircle, Hourglass, Package, Storefront, Truck, WarningCircle, type AppIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { StatusTone } from "../lib/status"
import type { ParcelStatus } from "../schema"

// Small pieces shared by the list, the parcel page and Today's widget.

const ICONS: Record<ParcelStatus, AppIcon> = {
  pending: Hourglass,
  in_transit: Truck,
  out_for_delivery: Truck,
  ready_for_pickup: Storefront,
  delivered: CheckCircle,
  exception: WarningCircle,
  returned: WarningCircle,
}

export function StatusIcon({ status, tone, className }: { status: ParcelStatus; tone: StatusTone; className?: string }) {
  const Icon = ICONS[status] ?? Package
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        tone === "ready"
          ? "bg-warning-surface text-warning-text"
          : tone === "problem"
            ? "bg-error-surface text-destructive"
            : tone === "done" || tone === "waiting"
              ? "bg-track text-muted-foreground"
              : "bg-secondary text-text-accent",
        className,
      )}
    >
      <Icon className="size-5" />
    </span>
  )
}

// The type style sits outside cn(): tailwind-merge reads `text-caption` as a
// text colour and would drop it next to the tone's colour.
const pill = "inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap"

export function StatusChip({ label, tone, className }: { label: string; tone: StatusTone; className?: string }) {
  return (
    <span
      className={`text-caption ${cn(
        pill,
        (tone === "waiting" || tone === "done") && "bg-track text-muted-foreground",
        tone === "moving" && "bg-accent-500/10 text-text-accent",
        tone === "ready" && "bg-warning-surface font-semibold text-warning-text",
        tone === "problem" && "bg-error-surface font-semibold text-destructive",
        className,
      )}`}
    >
      {label}
    </span>
  )
}
