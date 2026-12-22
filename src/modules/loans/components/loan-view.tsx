"use client"

import { useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { AddressBook, Alarm, ArrowLeft, ArrowUpRight, Bell, CheckCircle, Pencil, Receipt, RotateCcw, Trash2, X } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { rawHref } from "@/modules/files/lib/links"
import { dayLabel, daysBetween, formatDate } from "../lib/dates"
import { REMINDER_TIME } from "../lib/reminders"
import { balanceSentence, balances } from "../lib/totals"
import type { LoanDetail } from "../schema"
import { addLoanPerson, deleteLoan, logLoanInBudget } from "../server-actions"
import { directionLabels, LoanIcon, StatusChip } from "./bits"
import { useLoanActions } from "./use-loan-actions"

const daysWord = (n: number) => (n === 1 ? "1 day" : `${n} days`)

/** One entry: who, what, since when and until when; Returned, a week more, Write off; Budget and People links. */
export function LoanView({ loan }: { loan: LoanDetail }) {
  const router = useRouter()
  const { pending, returned, writtenOff, snooze, reopen } = useLoanActions()
  const [busy, start] = useTransition()
  const open = loan.status === "out"
  const lent = loan.direction === "lent"
  const [balance] = loan.amount && open ? balances([loan]) : []
  const daysOut = daysBetween(loan.startedOn, loan.closedOn ?? loan.today)

  function remove() {
    const id = loan.id
    removeWithUndo({
      message: `“${loan.title}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/loans", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/loans/${id}`)
      },
      commit: () => deleteLoan({ id }),
    })
  }

  function addPerson() {
    start(async () => {
      const result = await safeAction(() => addLoanPerson({ id: loan.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success(`${result.value.name} added to People`)
    })
  }

  function logBudget(which: "handover" | "return") {
    start(async () => {
      const result = await safeAction(() => logLoanInBudget({ id: loan.id, which }))
      if (!result.ok) return void toast.error(result.error)
      toast.success("Logged in Budget", { action: { label: "Open", onClick: () => router.push(result.value.href) } })
    })
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/loans" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground max-sm:h-11")}>
          <ArrowLeft />
          Lent & borrowed
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link href={`/app/loans/${loan.id}/edit`} transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete entry">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className="glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="loan-title">
        <div className="flex items-start gap-3">
          <LoanIcon direction={loan.direction} money={Boolean(loan.amount)} tone={loan.state.tone} className="size-12" />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="text-eyebrow text-text-accent">{directionLabels[loan.direction]}</p>
            <h1 id="loan-title" className="text-greeting wrap-anywhere">
              {loan.title}
            </h1>
            <p className="text-body text-muted-foreground">
              {lent ? "to " : "from "}
              {loan.personId ? (
                <Link
                  href={`/app/people/${loan.personId}`}
                  className="text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {loan.name}
                </Link>
              ) : (
                <span className="text-foreground">{loan.name}</span>
              )}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusChip tone={loan.state.tone} label={loan.state.label} />
          <p className="text-meta text-muted-foreground">{loan.state.detail}</p>
        </div>
        {balance && <p className="text-body-strong tabular-nums">{balanceSentence(balance)}</p>}

        <dl className="grid grid-cols-2 gap-3 border-t border-hairline pt-4">
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">{lent ? "Lent on" : "Borrowed on"}</dt>
            <dd className="text-body-strong tabular-nums">{formatDate(loan.startedOn)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">{open ? "Out for" : "Was out for"}</dt>
            <dd className="text-body tabular-nums">{daysOut === 0 ? "Since today" : daysWord(daysOut)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Agreed day</dt>
            <dd className="text-body tabular-nums">{loan.expectedOn ? formatDate(loan.expectedOn) : "—"}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">{open ? "Reminder" : loan.status === "returned" ? (lent ? "Returned" : "Given back") : "Written off"}</dt>
            <dd className="text-body tabular-nums">{open ? formatDate(loan.remindOn) : loan.closedOn ? formatDate(loan.closedOn) : "—"}</dd>
          </div>
        </dl>

        {loan.note && <p className="text-body whitespace-pre-line wrap-anywhere text-muted-foreground">{loan.note}</p>}

        {loan.photoFileId && (
          <a href={rawHref(loan.photoFileId, "inline")} target="_blank" rel="noopener noreferrer" className="block w-fit max-w-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {/* eslint-disable-next-line @next/next/no-img-element -- a presigned redirect, not an optimizable asset */}
            <img src={rawHref(loan.photoFileId, "inline")} alt={`Photo of ${loan.title}`} loading="lazy" className="max-h-72 w-auto max-w-full rounded-lg bg-muted object-contain ring-1 ring-foreground/10" />
          </a>
        )}

        <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
          {open ? (
            <>
              <Button
                type="button"
                size="lg"
                variant={loan.state.tone === "overdue" || loan.state.tone === "today" ? "default" : "outline"}
                className="h-11 md:h-9"
                onClick={() => returned(loan)}
                disabled={pending}
              >
                <CheckCircle />
                {lent ? "Returned" : "Given back"}
              </Button>
              <Button type="button" size="lg" variant="ghost" className="h-11 md:h-9" onClick={() => snooze(loan)} disabled={pending}>
                <Alarm />
                Remind me in a week
              </Button>
              <Button type="button" size="lg" variant="ghost" className="h-11 md:h-9" onClick={() => writtenOff(loan)} disabled={pending}>
                <X />
                Write off
              </Button>
            </>
          ) : (
            <Button type="button" size="lg" variant="outline" className="h-11 md:h-9" onClick={() => reopen(loan)} disabled={pending}>
              <RotateCcw />
              Still out
            </Button>
          )}
        </div>
      </section>

      {open && (
        <section aria-labelledby="loan-reminder" className="glass grid gap-1 rounded-xl p-4 md:p-6">
          <h2 id="loan-reminder" className="text-card-title flex items-center gap-2">
            <Bell className="size-4 text-text-accent" />
            Telegram reminder
          </h2>
          <p className="text-meta text-muted-foreground">
            {loan.nextReminder
              ? `osbot reminds you on ${dayLabel(loan.nextReminder, loan.today)} at ${REMINDER_TIME}, with Returned, “in a week” and Open.`
              : "The reminder day has passed. “Remind me in a week” sends one more."}
          </p>
        </section>
      )}

      {(!loan.personId || (loan.amount && loan.budgetAvailable)) && (
        <section aria-label="More" className="glass grid gap-3 rounded-xl p-4 md:p-6">
          {!loan.personId && (
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-meta min-w-0 flex-1 basis-48 text-muted-foreground">{loan.name} isn&apos;t in People.</p>
              <Button type="button" variant="outline" className="h-11 md:h-9" onClick={addPerson} disabled={busy}>
                <AddressBook />
                Add to People
              </Button>
            </div>
          )}
          {loan.amount && loan.budgetAvailable && (
            <div className="grid gap-2">
              <p className="text-meta text-muted-foreground">Nothing goes to Budget by itself. Log the money there when you want it in your accounts.</p>
              <div className="flex flex-wrap gap-2">
                <BudgetButton
                  href={loan.budget.handover}
                  label={lent ? "Log the money out" : "Log the money in"}
                  done={lent ? "Money out in Budget" : "Money in in Budget"}
                  onLog={() => logBudget("handover")}
                  disabled={busy}
                />
                {loan.status === "returned" && (
                  <BudgetButton
                    href={loan.budget.return}
                    label={lent ? "Log the repayment" : "Log paying it back"}
                    done="Repayment in Budget"
                    onLog={() => logBudget("return")}
                    disabled={busy}
                  />
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </article>
  )
}

function BudgetButton({ href, label, done, onLog, disabled }: { href: string | null; label: string; done: string; onLog: () => void; disabled: boolean }) {
  if (href) {
    return (
      <Link href={href} className={cn(buttonVariants({ variant: "ghost" }), "h-11 text-text-accent md:h-9")}>
        <Receipt />
        {done}
        <ArrowUpRight />
      </Link>
    )
  }
  return (
    <Button type="button" variant="outline" className="h-11 md:h-9" onClick={onLog} disabled={disabled}>
      <Receipt />
      {label}
    </Button>
  )
}
