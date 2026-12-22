"use client"

import { useEffect, useState, useTransition } from "react"
import { Receipt, Search, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { formatMoney } from "@/modules/budget/lib/money"
import { formatDate } from "../lib/dates"
import type { ExpenseOption } from "../schema"
import { searchExpenses } from "../server-actions"

export const expenseLine = (e: ExpenseOption) => [formatDate(e.occurredOn), e.note || e.categoryName || "Expense"].join(" · ")

/**
 * "Paid with": a Budget expense, picked from the recent ones (the budget
 * module's own list). Picking one can fill the date, price and shop.
 */
export function ExpensePicker({ value, onChange }: { value: ExpenseOption | null; onChange: (expense: ExpenseOption | null) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <fieldset className="grid gap-2">
      <legend className="text-small mb-1.5 text-muted-foreground">Paid with (optional)</legend>
      {value ? (
        <div className="flex min-h-11 items-center gap-2.5 rounded-lg bg-field px-2 py-1.5">
          <Receipt className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="grid min-w-0 flex-1">
            <span className="text-body truncate">{expenseLine(value)}</span>
            <span className="text-caption truncate text-muted-foreground tabular-nums">
              {formatMoney(value.amountMinor, value.currency)} · {value.accountName}
            </span>
          </span>
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-9" onClick={() => onChange(null)} aria-label="Unlink the expense">
            <X />
          </Button>
        </div>
      ) : (
        <div>
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setOpen(true)}>
            <Receipt />
            Pick from Budget
          </Button>
        </div>
      )}
      <PickerDialog
        open={open}
        onOpenChange={setOpen}
        onPick={(expense) => {
          onChange(expense)
          setOpen(false)
        }}
      />
    </fieldset>
  )
}

function PickerDialog({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (expense: ExpenseOption) => void }) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<ExpenseOption[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(
      () =>
        start(async () => {
          const result = await safeAction(() => searchExpenses({ query, limit: 40 }))
          if (!result.ok) return setError(result.error)
          setError(null)
          setResults(result.value)
        }),
      query ? 250 : 0,
    )
    return () => clearTimeout(timer)
  }, [open, query])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Paid with</DialogTitle>
          <DialogDescription>Recent expenses in Budget. Nothing changes there.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="warranty-expense-search" className="sr-only">
            Search expenses
          </label>
          <Input
            id="warranty-expense-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes, categories, tags"
            autoComplete="off"
            className="h-11 pl-9 md:h-9"
          />
        </div>
        <div className="min-h-0 overflow-y-auto" aria-busy={pending}>
          {error ? (
            <p className="text-meta text-destructive">{error}</p>
          ) : results && results.length === 0 ? (
            <p className="text-meta text-muted-foreground">{query ? "No expenses match." : "No expenses yet."}</p>
          ) : (
            <ul className="grid gap-1">
              {(results ?? []).map((expense) => (
                <li key={expense.id}>
                  <button
                    type="button"
                    onClick={() => onPick(expense)}
                    className="flex min-h-12 w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <span className="grid min-w-0 flex-1">
                      <span className="text-body truncate">{expense.note || expense.categoryName || "Expense"}</span>
                      <span className="text-caption truncate text-muted-foreground tabular-nums">
                        {formatDate(expense.occurredOn)}
                        {expense.categoryName && expense.note ? ` · ${expense.categoryName}` : ""}
                      </span>
                    </span>
                    <span className="text-body shrink-0 tabular-nums">{formatMoney(expense.amountMinor, expense.currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
