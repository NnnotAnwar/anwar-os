"use client"

import { useRouter } from "next/navigation"
import { useId, useState, useTransition } from "react"
import { toast } from "sonner"
import { fieldClass } from "@/components/editor-fields"
import { MainAction } from "@/components/telegram/main-action"
import { confirmAction, haptic } from "@/components/telegram/web-app"
import { Button } from "@/components/ui/button"
import { createInFlight, safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { CategoryDot, DirectionToggle, selectClass } from "@/modules/budget/components/bits"
import { amountToInput, formatMoney } from "@/modules/budget/lib/money"
import { createTransaction, deleteTransactions, updateTransaction } from "@/modules/budget/server-actions"
import type { EntryData } from "../_lib/data"
import { checkEntry, type Direction } from "../_lib/mini-budget"

/** Chips shown before "More": the most used ones fit in two rows on a phone. */
const CHIPS = 8

export type EditedTransaction = {
  id: string
  accountId: string
  categoryId: string | null
  amountMinor: number
  occurredOn: string
  note: string
  tags: string[]
}

/**
 * Quick add (no `editing`) and editing one transaction. Saves through Budget's
 * server actions; the primary action is Telegram's MainButton inside Telegram.
 */
export function EntryForm({ data, editing }: { data: EntryData; editing?: EditedTransaction }) {
  const router = useRouter()
  const id = useId()
  const [direction, setDirection] = useState<Direction>(editing && editing.amountMinor > 0 ? "in" : "out")
  const [amount, setAmount] = useState(editing ? amountToInput(Math.abs(editing.amountMinor)) : "")
  const [categoryId, setCategoryId] = useState<string | null>(editing?.categoryId ?? null)
  const [accountId, setAccountId] = useState(editing?.accountId ?? data.defaultAccountId ?? "")
  const [note, setNote] = useState(editing?.note ?? "")
  const [day, setDay] = useState(editing?.occurredOn ?? data.today)
  const [showAll, setShowAll] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, startSaving] = useTransition()
  const [deleting, startDeleting] = useTransition()
  // A double tap on the MainButton lands before `saving` shows: one save at a time.
  const [once] = useState(createInFlight)

  const categories = direction === "out" ? data.expense : data.income
  // An edited transaction's category stays visible even when it isn't among the first chips.
  const selectedAt = categories.findIndex((c) => c.id === categoryId)
  const visible = showAll || selectedAt >= CHIPS ? categories : categories.slice(0, CHIPS)
  const account = data.accounts.find((a) => a.id === accountId)
  const currency = account?.currency ?? "CZK"
  const check = checkEntry(amount, direction)
  const noun = direction === "out" ? "expense" : "income"

  function changeDirection(next: Direction) {
    if (next === direction) return
    setDirection(next)
    setCategoryId(null)
    setShowAll(false)
    haptic("select")
  }

  function save() {
    if (!check.ok) {
      setError(check.error)
      haptic("error")
      return
    }
    if (!accountId) {
      setError("Add an account in Budget first.")
      haptic("error")
      return
    }
    setError(null)
    const fields = { accountId, categoryId, amountMinor: check.amountMinor, occurredOn: day, note: note.trim(), tags: editing?.tags ?? [] }
    startSaving(() =>
      once(async () => {
        const result = editing ? await safeAction(() => updateTransaction({ id: editing.id, ...fields })) : await safeAction(() => createTransaction(fields))
        if (!result.ok) {
          toast.error(result.error)
          haptic("error")
          return
        }
        haptic("success")
        const category = categories.find((c) => c.id === categoryId)
        const what = `${formatMoney(Math.abs(check.amountMinor), currency, data.locale)}${category ? ` · ${category.name}` : ""}`
        if (editing) {
          toast.success(`Saved: ${what}`)
          router.replace("/tg/budget/recent")
          return
        }
        toast.success(`Added: ${what}`)
        setAmount("")
        setNote("")
        router.refresh()
      }),
    )
  }

  function remove() {
    if (!editing) return
    startDeleting(async () => {
      if (!(await confirmAction(`Delete this ${noun}?`))) return
      const result = await safeAction(() => deleteTransactions({ ids: [editing.id] }))
      if (!result.ok) {
        toast.error(result.error)
        haptic("error")
        return
      }
      haptic("success")
      toast.success(direction === "out" ? "Expense deleted" : "Income deleted")
      router.replace("/tg/budget/recent")
    })
  }

  return (
    <form
      className="grid grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <DirectionToggle value={direction} onChange={changeDirection} idPrefix={id} />

      <div className="glass grid gap-1.5 rounded-xl p-4">
        <label htmlFor={`${id}-amount`} className="text-small text-muted-foreground">
          {direction === "out" ? "Spent" : "Received"}
        </label>
        <div className="flex items-baseline gap-2">
          <input
            id={`${id}-amount`}
            inputMode="decimal"
            autoComplete="off"
            enterKeyHint="done"
            placeholder="0"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value)
              if (error) setError(null)
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            autoFocus={!editing}
            className="w-0 min-w-0 flex-1 bg-transparent font-display text-4xl font-bold tracking-[-0.02em] tabular-nums outline-none placeholder:text-muted-foreground/50"
          />
          <span className="text-body-strong text-muted-foreground">{currency}</span>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-caption text-destructive">
            {error}
          </p>
        )}
      </div>

      <fieldset className="grid gap-2">
        <legend className="text-small mb-2 text-muted-foreground">Category</legend>
        {categories.length === 0 ? (
          <p className="text-small text-muted-foreground">No {noun} categories yet. Add them in the full app.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {visible.map((c) => {
              const active = c.id === categoryId
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setCategoryId(active ? null : c.id)
                    haptic("select")
                  }}
                  className={cn(
                    "text-small inline-flex h-11 max-w-full items-center gap-2 rounded-full border border-field-border bg-field px-3.5 outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50",
                    active && "border-accent-500 bg-accent-500/12 text-foreground ring-1 ring-accent-500",
                  )}
                >
                  <CategoryDot color={c.color} />
                  <span className="truncate">
                    {c.parentName && <span className="text-muted-foreground">{c.parentName} · </span>}
                    {c.name}
                  </span>
                </button>
              )
            })}
            {!showAll && visible.length < categories.length && (
              <button
                type="button"
                onClick={() => setShowAll(true)}
                className="text-small inline-flex h-11 items-center rounded-full px-3.5 text-text-accent outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                More ({categories.length - visible.length})
              </button>
            )}
          </div>
        )}
      </fieldset>

      {data.pickAccount && (
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-account`} className="text-small text-muted-foreground">
            Account
          </label>
          <select id={`${id}-account`} value={accountId} onChange={(e) => setAccountId(e.target.value)} className={cn(selectClass, "md:h-11 md:text-base")}>
            {data.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.currency}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-note`} className="text-small text-muted-foreground">
            Note
          </label>
          <input
            id={`${id}-note`}
            value={note}
            maxLength={500}
            placeholder="Optional"
            enterKeyHint="done"
            onChange={(e) => setNote(e.target.value)}
            className={cn(fieldClass, "md:h-11 md:text-base")}
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={`${id}-day`} className="text-small text-muted-foreground">
            Date
          </label>
          <input
            id={`${id}-day`}
            type="date"
            required
            value={day}
            onChange={(e) => e.target.value && setDay(e.target.value)}
            className={cn(fieldClass, "w-40 tabular-nums md:h-11 md:text-base dark:[color-scheme:dark]")}
          />
        </div>
      </div>

      {editing && (
        <Button type="button" variant="destructive" className="h-11" disabled={deleting || saving} onClick={remove}>
          Delete {noun}
        </Button>
      )}

      {/* Enter in a field saves too; the visible button is MainAction's. */}
      <button type="submit" hidden aria-hidden tabIndex={-1} />
      <MainAction
        text={editing ? "Save changes" : `Save ${noun}`}
        onClick={save}
        disabled={!amount.trim() || deleting}
        pending={saving}
      />
    </form>
  )
}
