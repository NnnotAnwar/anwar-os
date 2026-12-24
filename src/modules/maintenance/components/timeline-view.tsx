import Link from "next/link"
import { NAV_FORWARD } from "@/components/motion"
import { cn } from "@/lib/utils"
import { formatMonth, formatShortDate } from "../lib/dates"
import type { TimelineMonth } from "../lib/timeline"
import { CATEGORY_ICONS } from "./bits"

/**
 * The next 12 months: a column of months on a phone, a grid from tablets up.
 * Later cycles of recurring items are projected (shown lighter) as if each is
 * done on time.
 */
export function TimelineView({ months, today }: { months: TimelineMonth[]; today: string }) {
  const thisYear = today.slice(0, 4)
  return (
    <div className="grid gap-3">
      <ol className="motion-list grid gap-2 sm:grid-cols-2 lg:grid-cols-3" aria-label="The next 12 months">
        {months.map((month) => (
          <li key={month.month} className={cn("glass grid content-start gap-2 rounded-xl p-3", month.entries.length === 0 && "opacity-70")}>
            <h3 className="text-small flex items-baseline justify-between gap-2">
              <span className="font-semibold">{formatMonth(month.month, month.month.slice(0, 4) !== thisYear)}</span>
              <span className="text-caption text-muted-foreground tabular-nums">{month.entries.length || "—"}</span>
            </h3>
            {month.entries.length > 0 && (
              <ul className="motion-list grid gap-0.5">
                {month.entries.map((entry) => {
                  const Icon = CATEGORY_ICONS[entry.category]
                  return (
                    <li key={`${entry.id}-${entry.day}`}>
                      <Link
                        href={`/app/maintenance/${entry.id}`}
                        transitionTypes={NAV_FORWARD}
                        className={cn(
                          "text-meta -mx-1.5 flex min-h-11 items-center gap-2 rounded-lg px-1.5 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8",
                          entry.projected && "text-muted-foreground",
                        )}
                      >
                        <Icon className={cn("size-4 shrink-0", entry.overdue ? "text-destructive" : "text-text-accent", entry.projected && "opacity-60")} aria-hidden />
                        <span className={cn("w-12 shrink-0 tabular-nums", entry.overdue ? "text-destructive" : "text-muted-foreground")}>
                          {formatShortDate(entry.day)}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{entry.title}</span>
                        {entry.overdue && <span className="text-caption shrink-0 text-destructive">overdue</span>}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </li>
        ))}
      </ol>
      <p className="text-caption text-muted-foreground">Lighter rows are later rounds, assuming each is done on time.</p>
    </div>
  )
}
