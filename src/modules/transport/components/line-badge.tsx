import { cn } from "@/lib/utils"
import { badgeColors, modeLabels, type Mode } from "../lib/modes"

/**
 * A line number on its PID colour: "22" on tram burgundy, "B" on metro
 * yellow. The type style sits outside cn(): tailwind-merge would read
 * `text-caption` as a text colour and drop it next to the badge's.
 */
export function LineBadge({ line, mode, night = false, className }: { line: string; mode: Mode; night?: boolean; className?: string }) {
  return (
    <span
      className={`text-caption ${cn(
        "inline-flex h-6 min-w-9 shrink-0 items-center justify-center rounded-md px-1.5 font-bold tabular-nums",
        badgeColors(mode, line, night),
        className,
      )}`}
    >
      <span className="sr-only">{night ? "Night " : ""}{modeLabels[mode]} </span>
      {line}
    </span>
  )
}
