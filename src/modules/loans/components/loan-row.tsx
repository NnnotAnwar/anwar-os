"use client"

import Link from "next/link"
import { Alarm, Check, MoreHorizontal, RotateCcw, X } from "@/components/icons"
import { NAV_FORWARD } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { formatShortDate } from "../lib/dates"
import type { LoanItem } from "../schema"
import { LoanIcon, StatusChip, whoLine } from "./bits"
import { useLoanActions } from "./use-loan-actions"

/**
 * One entry: opens its page; ✓ Returned in one tap (with Undo), "Remind me in
 * a week" and Write off in the menu. `showWho` is off on a person's own page.
 */
export function LoanRow({ loan, showWho = true }: { loan: LoanItem; showWho?: boolean }) {
  const { pending, returned, writtenOff, snooze, reopen } = useLoanActions()
  const open = loan.status === "out"
  // Closed: the chip already says Returned / Written off, so just the day.
  const when = open ? loan.state.detail : loan.closedOn ? formatShortDate(loan.closedOn) : ""
  const meta = [showWho ? whoLine(loan.direction, loan.name) : loan.direction === "lent" ? "Lent" : "Borrowed", when].filter(Boolean).join(" · ")
  return (
    <li className={cn("glass flex min-h-16 items-center gap-1 rounded-xl p-1.5 pl-3 md:gap-2 md:pl-4", pending && "opacity-70")}>
      <Link
        href={`/app/loans/${loan.id}`}
        transitionTypes={NAV_FORWARD}
        className="press -my-1.5 -ml-3 flex min-h-16 min-w-0 flex-1 items-center gap-3 rounded-xl py-1.5 pl-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:-ml-4 md:pl-4"
      >
        <LoanIcon direction={loan.direction} money={Boolean(loan.amount)} tone={loan.state.tone} />
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-body-strong truncate">{loan.title}</span>
          <span className="text-caption flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <StatusChip tone={loan.state.tone} label={loan.state.label} className="h-5 px-1.5 sm:hidden" />
            <span className="truncate">{meta}</span>
          </span>
        </span>
        <StatusChip tone={loan.state.tone} label={loan.state.label} className="max-sm:hidden" />
      </Link>
      {open ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9"
            onClick={() => returned(loan)}
            disabled={pending}
            aria-label={`Mark ${loan.title} ${loan.direction === "lent" ? "returned" : "given back"}`}
            title={loan.direction === "lent" ? "Returned" : "Given back"}
          >
            <Check />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-9" aria-label={`${loan.title}: more`} />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => snooze(loan)}>
                <Alarm />
                Remind me in a week
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => writtenOff(loan)}>
                <X />
                Write off
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 text-muted-foreground hover:text-foreground md:size-9"
          onClick={() => reopen(loan)}
          disabled={pending}
          aria-label={`Put ${loan.title} back as still out`}
          title="Still out"
        >
          <RotateCcw />
        </Button>
      )}
    </li>
  )
}
