import { ArrowBendUpLeft, ArrowBendUpRight, Coins } from "@/components/icons"
import { cn } from "@/lib/utils"
import type { LoanTone } from "../lib/status"
import type { LoanDirection } from "../schema"

// Small pieces shared by the list, the detail page and People's section.

export const directionLabels: Record<LoanDirection, string> = { lent: "Lent", borrowed: "Borrowed" }

/** "Lent to Petr" / "Borrowed from Anna". */
export const whoLine = (direction: LoanDirection, name: string) => (direction === "lent" ? `Lent to ${name}` : `Borrowed from ${name}`)

/** The direction (out ↗ / in ↩), coins for money, tinted by where it stands. */
export function LoanIcon({ direction, money, tone, className }: { direction: LoanDirection; money: boolean; tone: LoanTone; className?: string }) {
  const Icon = money ? Coins : direction === "lent" ? ArrowBendUpRight : ArrowBendUpLeft
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg",
        tone === "overdue"
          ? "bg-error-surface text-destructive"
          : tone === "today"
            ? "bg-warning-surface text-warning-text"
            : tone === "returned" || tone === "written_off"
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

export function StatusChip({ tone, label, className }: { tone: LoanTone; label: string; className?: string }) {
  return (
    <span
      className={`text-caption ${cn(
        pill,
        (tone === "later" || tone === "returned" || tone === "written_off") && "bg-track text-muted-foreground",
        tone === "soon" && "bg-accent-500/10 text-text-accent",
        tone === "today" && "bg-warning-surface font-semibold text-warning-text",
        tone === "overdue" && "bg-error-surface font-semibold text-destructive",
        className,
      )}`}
    >
      {label}
    </span>
  )
}
