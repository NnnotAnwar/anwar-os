// Pure helpers of the Budget Mini App (/tg/budget): the category order of the
// quick-add chips, the entry form's checks, day groups for "Recent" and the
// month-over-month line. No server-only imports, so they're unit-tested.

import { rankCategories, type CategoryUsage } from "@/modules/budget/bot-api/lib"
import { addDaysIso, formatDay } from "@/modules/budget/lib/dates"
import { parseAmount } from "@/modules/budget/lib/money"
import type { Category, CategoryKind, Transaction } from "@/modules/budget/schema"

export type Direction = "out" | "in"

export const kindOf = (direction: Direction): CategoryKind => (direction === "out" ? "expense" : "income")
export const directionOf = (amountMinor: number): Direction => (amountMinor < 0 ? "out" : "in")

/** A chip in the picker: subcategories carry their parent's name. */
export type PickerCategory = { id: string; name: string; parentName: string | null; color: string; kind: CategoryKind; uses: number }

/**
 * How often each category was used, from recent transactions (newest first or
 * not): the count and the latest day. Transfers and uncategorised rows don't count.
 */
export function categoryUsage(transactions: Pick<Transaction, "categoryId" | "occurredOn" | "transferId">[]): CategoryUsage[] {
  const by = new Map<string, CategoryUsage>()
  for (const t of transactions) {
    if (!t.categoryId || t.transferId) continue
    const u = by.get(t.categoryId)
    if (u) {
      u.uses += 1
      if (t.occurredOn > u.lastUsedAt) u.lastUsedAt = t.occurredOn
    } else {
      by.set(t.categoryId, { categoryId: t.categoryId, uses: 1, lastUsedAt: t.occurredOn })
    }
  }
  return [...by.values()]
}

/** Open categories of one kind, most used first (ties: most recent, then by name). */
export function pickerCategories(categories: Category[], usage: CategoryUsage[], kind: CategoryKind): PickerCategory[] {
  const names = new Map(categories.map((c) => [c.id, c.name]))
  return rankCategories(
    categories
      .filter((c) => c.kind === kind && !c.archived)
      .map((c) => ({
        id: c.id,
        name: c.name,
        parentName: c.parentId ? (names.get(c.parentId) ?? null) : null,
        color: c.color,
        kind: c.kind,
      })),
    usage,
  )
}

export type EntryCheck = { ok: true; amountMinor: number } | { ok: false; error: string }

/**
 * The signed amount to save, or why not. The direction toggle decides the
 * sign; a typed "+" or "-" is ignored, so "−250" as money out is still 250 out.
 */
export function checkEntry(amountText: string, direction: Direction): EntryCheck {
  if (!amountText.trim()) return { ok: false, error: "Enter an amount." }
  const parsed = parseAmount(amountText)
  if (!parsed) return { ok: false, error: "That doesn't look like an amount." }
  if (parsed.minor === 0) return { ok: false, error: "Enter an amount above zero." }
  return { ok: true, amountMinor: direction === "out" ? -parsed.minor : parsed.minor }
}

/** True when the owner's open accounts use more than one currency (then the form shows an account picker). */
export function hasSeveralCurrencies(accounts: { currency: string }[]): boolean {
  return new Set(accounts.map((a) => a.currency)).size > 1
}

/** "Today", "Yesterday", or "16 Nov". */
export function dayLabel(iso: string, today: string, locale = "en"): string {
  if (iso === today) return "Today"
  if (iso === addDaysIso(today, -1)) return "Yesterday"
  return formatDay(iso, locale, today)
}

/** Transactions in runs of one day, in the order given (newest first from listTransactions). */
export function groupByDay<T extends { occurredOn: string }>(rows: T[]): { day: string; rows: T[] }[] {
  const groups: { day: string; rows: T[] }[] = []
  for (const row of rows) {
    const last = groups.at(-1)
    if (last && last.day === row.occurredOn) last.rows.push(row)
    else groups.push({ day: row.occurredOn, rows: [row] })
  }
  return groups
}

/**
 * This month's spending against last month's: the difference and whole
 * percent (null when last month had none), "more" / "less" / "same".
 */
export function compareMonths(currentMinor: number, previousMinor: number): {
  diffMinor: number
  percent: number | null
  trend: "more" | "less" | "same"
} {
  const diffMinor = currentMinor - previousMinor
  const percent = previousMinor > 0 ? Math.round((Math.abs(diffMinor) / previousMinor) * 100) : null
  return { diffMinor, percent, trend: diffMinor > 0 ? "more" : diffMinor < 0 ? "less" : "same" }
}
