"use client"

import { useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Field, fieldClass } from "@/components/editor-fields"
import { Alarm, ArrowLeft, ArrowUpRight, Bell, CheckCircle, History, Paperclip, Pencil, Receipt, SkipForward, Trash2 } from "@/components/icons"
import { pendingRemovals } from "@/components/list/pending"
import { NAV_BACK, NAV_FORWARD } from "@/components/motion"
import { Button, buttonVariants } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { amountToInput, CURRENCIES, formatMoney, parseAmount } from "@/modules/budget/lib/money"
import { categoryLabels } from "../lib/categories"
import { dayLabel, formatDate } from "../lib/dates"
import { REMINDER_TIME } from "../lib/reminders"
import { scheduleHint } from "../lib/schedule"
import { daysWord, needsAttention } from "../lib/status"
import type { ItemDetail, LogEntry } from "../schema"
import { deleteEntry, deleteItem, logEntryExpense, markItemDone } from "../server-actions"
import { CategoryIcon, StatusChip } from "./bits"
import { ReceiptPicker } from "./receipt-picker"
import { nextLine, useItemActions } from "./use-item-actions"

/** One item: its schedule and status, Done (with cost, note and receipt), Snooze, Skip, reminders and history. */
export function ItemView({ item, budget }: { item: ItemDetail; budget: boolean }) {
  const router = useRouter()
  const { pending, skip, snooze, unsnooze, undo } = useItemActions()
  const [doneOpen, setDoneOpen] = useState(false)
  const finished = Boolean(item.completedOn)
  const urgent = needsAttention(item.status)

  function remove() {
    const id = item.id
    removeWithUndo({
      message: `“${item.title}” deleted`,
      hide: () => {
        pendingRemovals.add(id)
        router.push("/app/maintenance", { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(id)
        router.push(`/app/maintenance/${id}`)
      },
      commit: () => deleteItem({ id }),
    })
  }

  return (
    <article className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex min-h-9 items-center gap-1">
        <Link href="/app/maintenance" transitionTypes={NAV_BACK} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "-ml-2.5 text-muted-foreground")}>
          <ArrowLeft />
          Maintenance
        </Link>
        <div className="ml-auto flex items-center gap-1">
          <Link href={`/app/maintenance/${item.id}/edit`} transitionTypes={NAV_FORWARD} className={cn(buttonVariants({ variant: "ghost", size: "lg" }), "h-11 md:h-9")}>
            <Pencil />
            Edit
          </Link>
          <Button variant="ghost" size="icon" className="size-11 md:size-9" onClick={remove} aria-label="Delete chore">
            <Trash2 />
          </Button>
        </div>
      </div>

      <section className="glass grid gap-4 rounded-xl p-4 [--glass-shadow:var(--shadow-glass-lg)] md:p-6" aria-labelledby="item-title">
        <div className="flex items-start gap-3">
          <CategoryIcon category={item.category} tone={item.status.tone} className="size-12" />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="text-eyebrow text-text-accent">{categoryLabels[item.category]}</p>
            <h1 id="item-title" className="text-greeting wrap-anywhere">
              {item.title}
            </h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusChip status={item.status} />
          <p className="text-meta text-muted-foreground">{item.status.detail}</p>
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-hairline pt-4">
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">{finished ? "Was due" : "Next due"}</dt>
            <dd className="text-body-strong tabular-nums">{formatDate(item.dueOn)}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Last done</dt>
            <dd className="text-body tabular-nums">{item.lastDoneOn ? formatDate(item.lastDoneOn) : "—"}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Schedule</dt>
            <dd className="text-body">{item.scheduleLabel}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-caption text-muted-foreground">Usual cost</dt>
            <dd className="text-body tabular-nums">{item.cost ? formatMoney(item.cost.minor, item.cost.currency) : "—"}</dd>
          </div>
        </dl>
        <p className="text-caption -mt-2 text-muted-foreground">{scheduleHint(item.schedule)}</p>
        {item.notes && <p className="text-body whitespace-pre-line wrap-anywhere text-muted-foreground">{item.notes}</p>}
        {item.link && (
          <a
            href={item.link}
            target="_blank"
            rel="noopener noreferrer"
            className="text-meta flex min-h-11 w-fit max-w-full min-w-0 items-center gap-1.5 text-text-accent underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
          >
            <span className="truncate">{item.link.replace(/^https?:\/\//, "")}</span>
            <ArrowUpRight className="size-3.5 shrink-0" />
          </a>
        )}
        {!finished && (
          <div className="grid gap-2 border-t border-hairline pt-4">
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="lg" variant={urgent ? "default" : "outline"} className="h-11 md:h-9" onClick={() => setDoneOpen(true)} disabled={pending}>
                <CheckCircle />
                Done…
              </Button>
              <Button type="button" size="lg" variant="ghost" className="h-11 md:h-9" onClick={() => snooze(item, "week")} disabled={pending}>
                <Alarm />
                Snooze a week
              </Button>
              <Button type="button" size="lg" variant="ghost" className="h-11 md:h-9" onClick={() => snooze(item, "month")} disabled={pending}>
                <Alarm />A month
              </Button>
              {item.schedule.kind !== "once" && (
                <Button type="button" size="lg" variant="ghost" className="h-11 md:h-9" onClick={() => skip(item)} disabled={pending}>
                  <SkipForward />
                  Skip this time
                </Button>
              )}
            </div>
            {item.status.snoozedUntil && (
              <p className="text-caption text-muted-foreground">
                💤 Snoozed until {formatDate(item.status.snoozedUntil)}.{" "}
                <button type="button" onClick={() => unsnooze(item)} className="text-text-accent underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                  Clear the snooze
                </button>
              </p>
            )}
          </div>
        )}
      </section>

      <DoneSheet item={item} budget={budget} open={doneOpen} onOpenChange={setDoneOpen} onUndo={undo} />
      {!finished && <RemindersCard item={item} />}
      <HistoryCard item={item} budget={budget} />
    </article>
  )
}

/** Done: when, what it cost (and Log expense in Budget), a note and a receipt. */
function DoneSheet({
  item,
  budget,
  open,
  onOpenChange,
  onUndo,
}: {
  item: ItemDetail
  budget: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  onUndo: (logId: string | null) => void
}) {
  const [doneOn, setDoneOn] = useState(item.today)
  const [amount, setAmount] = useState(item.cost ? amountToInput(item.cost.minor) : "")
  const [currency, setCurrency] = useState(item.cost?.currency ?? "CZK")
  const [note, setNote] = useState("")
  const [file, setFile] = useState<{ id: string; name: string; mime: string } | null>(null)
  const [logExpense, setLogExpense] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!doneOn) return setError("Pick the day it was done.")
    if (doneOn > item.today) return setError("It can't be done in the future.")
    let cost: { minor: number; currency: string } | null = null
    if (amount.trim()) {
      const parsed = parseAmount(amount)
      if (!parsed || parsed.sign === "-") return setError("Enter the cost as a number, e.g. 1500.")
      cost = { minor: parsed.minor, currency }
    }
    if (logExpense && !cost) return setError("Enter what it cost to log it in Budget.")
    start(async () => {
      const result = await safeAction(() => markItemDone({ id: item.id, doneOn, cost, note, fileId: file?.id ?? null, logExpense: logExpense && Boolean(cost) }))
      if (!result.ok) return setError(result.error)
      onOpenChange(false)
      setNote("")
      setFile(null)
      setLogExpense(false)
      const r = result.value
      toast.success(`Done · ${nextLine(r)}${r.expense ? " · logged in Budget" : ""}`, { action: { label: "Undo", onClick: () => onUndo(r.logId) } })
      if (r.expenseError) toast.error(r.expenseError)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{item.title}: done</DialogTitle>
          <DialogDescription>
            {item.schedule.kind === "once" ? "This finishes it." : "The next due date moves on from the day you pick."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="grid gap-4" aria-label="Mark done">
          <Field label="Done on">
            {(id) => (
              <input
                id={id}
                type="date"
                value={doneOn}
                max={item.today}
                onChange={(e) => {
                  setDoneOn(e.target.value)
                  setError(null)
                }}
                className={cn(fieldClass, "h-11 tabular-nums md:h-9 dark:[color-scheme:dark]")}
              />
            )}
          </Field>
          <Field label="What it cost (optional)">
            {(id) => (
              <div className="flex gap-2">
                <Input
                  id={id}
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value)
                    setError(null)
                  }}
                  placeholder="1500"
                  className="h-11 min-w-0 flex-1 tabular-nums md:h-9"
                />
                <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)} className={cn(fieldClass, "h-11 w-24 md:h-9")}>
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </Field>
          {budget && (
            <label className="text-meta flex min-h-11 cursor-pointer items-center gap-2.5 md:min-h-8">
              <input
                type="checkbox"
                checked={logExpense}
                onChange={(e) => setLogExpense(e.target.checked)}
                className="size-5 shrink-0 accent-[var(--color-primary)] md:size-4"
              />
              Log expense in Budget
              <span className="text-caption text-muted-foreground">(on your {currency} account)</span>
            </label>
          )}
          <Field label="Note (optional)">
            {(id) => (
              <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="e.g. New pads, garage on Vídeňská" className="h-11 text-base md:h-9 md:text-sm" />
            )}
          </Field>
          <ReceiptPicker file={file} onChange={setFile} onBusy={setUploading} />
          {error && (
            <p role="alert" className="text-caption text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2 border-t border-hairline pt-4">
            <Button type="submit" size="lg" className="h-11 md:h-9" disabled={pending || uploading}>
              Mark done
            </Button>
            <Button type="button" variant="ghost" size="lg" className="h-11 md:h-9" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const stageWords: Record<string, string> = { window: "reminder", due: "on the due day" }

function RemindersCard({ item }: { item: ItemDetail }) {
  const next = item.nextReminder
  const what = next ? (next.stage.startsWith("snooze-") ? "after the snooze" : (stageWords[next.stage] ?? next.stage)) : null
  return (
    <section aria-labelledby="item-reminders" className="glass grid gap-2 rounded-xl p-4 md:p-6">
      <h2 id="item-reminders" className="text-card-title flex items-center gap-2">
        <Bell className="size-4 text-text-accent" />
        Telegram reminders
      </h2>
      <p className="text-meta text-muted-foreground">
        At {REMINDER_TIME}: {item.remindDays > 0 ? `${daysWord(item.remindDays)} before and on the due day` : "on the due day"}, with Done and Snooze buttons.
      </p>
      {next && what && (
        <p className="text-meta">
          Next: {dayLabel(next.day, item.today)} at {REMINDER_TIME} · {what}
        </p>
      )}
    </section>
  )
}

function HistoryCard({ item, budget }: { item: ItemDetail; budget: boolean }) {
  const router = useRouter()
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [pending, start] = useTransition()
  const entries = item.log.filter((e) => !hidden.has(e.id))

  function logExpense(entry: LogEntry) {
    start(async () => {
      const result = await safeAction(() => logEntryExpense({ logId: entry.id }))
      if (!result.ok) return void toast.error(result.error)
      toast.success("Logged in Budget", { action: { label: "Open", onClick: () => router.push(result.value.href) } })
    })
  }

  function remove(entry: LogEntry) {
    removeWithUndo({
      message: "Entry deleted",
      hide: () => setHidden((s) => new Set(s).add(entry.id)),
      restore: () =>
        setHidden((s) => {
          const next = new Set(s)
          next.delete(entry.id)
          return next
        }),
      commit: () => deleteEntry({ logId: entry.id }),
    })
  }

  return (
    <section aria-labelledby="item-history" className="glass grid gap-2 rounded-xl p-4 md:p-6">
      <h2 id="item-history" className="text-card-title flex items-center gap-2">
        <History className="size-4 text-text-accent" />
        History
      </h2>
      {entries.length === 0 ? (
        <p className="text-meta text-muted-foreground">Nothing yet. Tap Done when it&apos;s done: the date, cost and receipt land here.</p>
      ) : (
        <ul className="motion-list grid divide-y divide-hairline">
          {entries.map((entry) => (
            <li key={entry.id} className="grid gap-1 py-2.5 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-body-strong tabular-nums">
                  {entry.kind === "skipped" ? "Skipped" : "Done"} {formatDate(entry.doneOn)}
                </span>
                {entry.cost && <span className="text-body tabular-nums">{formatMoney(entry.cost.minor, entry.cost.currency)}</span>}
              </div>
              {entry.dueOn && entry.kind === "done" && entry.dueOn !== entry.doneOn && (
                <span className="text-caption text-muted-foreground">
                  {entry.doneOn > entry.dueOn ? "late" : "early"} · was due {formatDate(entry.dueOn)}
                </span>
              )}
              {entry.note && <p className="text-meta text-muted-foreground">{entry.note}</p>}
              <div className="-ml-2 flex flex-wrap items-center gap-x-1">
                {entry.file && (
                  <Link
                    href={`/app/files/file/${entry.file.id}`}
                    className="text-caption flex min-h-11 items-center gap-1 rounded-lg px-2 text-text-accent outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                  >
                    <Paperclip className="size-3.5" />
                    <span className="max-w-48 truncate">{entry.file.name}</span>
                  </Link>
                )}
                {entry.budgetHref ? (
                  <Link
                    href={entry.budgetHref}
                    className="text-caption flex min-h-11 items-center gap-1 rounded-lg px-2 text-text-accent outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                  >
                    <Receipt className="size-3.5" />
                    In Budget
                  </Link>
                ) : (
                  budget &&
                  entry.cost && (
                    <button
                      type="button"
                      onClick={() => logExpense(entry)}
                      disabled={pending}
                      className="text-caption flex min-h-11 items-center gap-1 rounded-lg px-2 text-text-accent outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                    >
                      <Receipt className="size-3.5" />
                      Log expense
                    </button>
                  )
                )}
                <button
                  type="button"
                  onClick={() => remove(entry)}
                  className="text-caption ml-auto flex min-h-11 items-center gap-1 rounded-lg px-2 text-muted-foreground outline-none hover:bg-track hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8"
                  aria-label={`Delete the entry of ${formatDate(entry.doneOn)}`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
