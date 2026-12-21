"use client"

import Link from "next/link"
import { Alarm, Check, MoreHorizontal, SkipForward } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { formatMoney } from "@/modules/budget/lib/money"
import { categoryLabels } from "../lib/categories"
import type { MaintenanceItem } from "../schema"
import { CategoryIcon, StatusChip } from "./bits"
import { useItemActions } from "./use-item-actions"

/** One item: opens its page; ✓ Done in one tap (with Undo), Snooze and Skip in the menu. */
export function ItemRow({ item, showCategory = true }: { item: MaintenanceItem; showCategory?: boolean }) {
  const { pending, done, skip, snooze, unsnooze } = useItemActions()
  const finished = Boolean(item.completedOn)
  const meta = [showCategory ? categoryLabels[item.category] : null, item.scheduleLabel, item.cost ? `≈ ${formatMoney(item.cost.minor, item.cost.currency)}` : null]
    .filter(Boolean)
    .join(" · ")
  return (
    <li className={cn("glass flex min-h-16 items-center gap-1 rounded-xl p-1.5 pl-3 md:gap-2 md:pl-4", pending && "opacity-70")}>
      <Link
        href={`/app/maintenance/${item.id}`}
        transitionTypes={NAV_FORWARD}
        className="press -my-1.5 -ml-3 flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:-ml-4 md:pl-4"
      >
        <CategoryIcon category={item.category} tone={item.status.tone} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong truncate">{item.title}</span>
          <span className="text-caption flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <StatusChip status={item.status} className="h-5 px-1.5 sm:hidden" />
            <span className="truncate tabular-nums sm:hidden">{meta}</span>
            <span className="truncate max-sm:hidden">
              {item.status.detail}
              {meta && ` · ${meta}`}
            </span>
          </span>
        </span>
        <StatusChip status={item.status} className="max-sm:hidden" />
      </Link>
      {!finished && (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9"
            onClick={() => done(item)}
            disabled={pending}
            aria-label={`Mark ${item.title} done`}
            title="Done"
          >
            <Check />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-9" aria-label={`${item.title}: more`} />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => snooze(item, "week")}>
                <Alarm />
                Snooze a week
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => snooze(item, "month")}>
                <Alarm />
                Snooze a month
              </DropdownMenuItem>
              {item.status.snoozedUntil && <DropdownMenuItem onClick={() => unsnooze(item)}>Clear snooze</DropdownMenuItem>}
              {item.schedule.kind !== "once" && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => skip(item)}>
                    <SkipForward />
                    Skip this time
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </li>
  )
}
