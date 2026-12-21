import { Car, ClipboardText, Coins, Heart, House, Wrench, type AppIcon } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { ItemStatus, StatusTone } from "../lib/status"
import type { MaintenanceCategory } from "../schema"

// Small pieces shared by the list, the detail page, the timeline and Today's widget.

export const CATEGORY_ICONS: Record<MaintenanceCategory, AppIcon> = {
  car: Car,
  home: House,
  health: Heart,
  money: Coins,
  admin: ClipboardText,
  other: Wrench,
}

export function CategoryIcon({ category, tone, className }: { category: MaintenanceCategory; tone?: StatusTone; className?: string }) {
  const Icon = CATEGORY_ICONS[category]
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        tone === "overdue"
          ? "bg-error-surface text-destructive"
          : tone === "today"
            ? "bg-warning-surface text-warning-text"
            : tone === "done"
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
const pill = "inline-flex h-6 shrink-0 items-center rounded-md px-2 whitespace-nowrap tabular-nums"

export function StatusChip({ status, className }: { status: Pick<ItemStatus, "tone" | "label" | "snoozedUntil">; className?: string }) {
  const snoozed = Boolean(status.snoozedUntil)
  return (
    <span
      className={`text-caption ${cn(
        pill,
        snoozed && "bg-track text-muted-foreground",
        !snoozed && (status.tone === "later" || status.tone === "done") && "bg-track text-muted-foreground",
        !snoozed && status.tone === "soon" && "bg-accent-500/10 text-text-accent",
        !snoozed && status.tone === "today" && "bg-warning-surface font-semibold text-warning-text",
        !snoozed && status.tone === "overdue" && "bg-error-surface font-semibold text-destructive",
        className,
      )}`}
    >
      {snoozed ? `💤 ${status.label}` : status.label}
    </span>
  )
}
