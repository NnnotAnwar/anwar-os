// Pure helpers of the expense bot's internal API (/api/internal/budget-bot/*):
// its signature headers, the expense shape it speaks, and the category order
// of its picker. No server-only imports, so they are unit-tested directly.
//
// The bot speaks in entries: a positive amount spent (an expense) or received
// (income). Budget stores the same thing as a negative or positive transaction
// that isn't a transfer leg.

import { signatureHeaderNames } from "@/lib/signed-request"
import { fold, matchByName } from "../lib/quick-add"

/** x-budget-bot-timestamp, x-budget-bot-nonce, x-budget-bot-signature (bots/expenses/expenses_bot/signing.py). */
export const BUDGET_BOT_SIGNATURE_HEADERS = signatureHeaderNames("x-budget-bot")

export type EntryKind = "expense" | "income"

/**
 * An amount typed in another currency than its account's (12 EUR saved as
 * 302 CZK in a CZK account). Budget has no column for it, so it is kept,
 * readable, at the end of the note: "lunch · 12.00 EUR".
 */
export type OriginalAmount = { amountMinor: number; currency: string }

export type BotExpense = {
  id: string
  kind: EntryKind
  /** Spent (or, for income, received) in minor units of `currency`: always positive. */
  amountMinor: number
  currency: string
  categoryId: string | null
  categoryName: string | null
  /** The note without the original amount (see OriginalAmount). */
  note: string
  /** What was typed when it was in another currency than the account's; null otherwise. */
  original: OriginalAmount | null
  /** The day it counts for (YYYY-MM-DD). */
  occurredOn: string
  /** When it was recorded (ISO instant): the bot shows its time when it is on occurredOn. */
  recordedAt: string
  accountId: string
  accountName: string
}

export type ExpenseRow = Omit<BotExpense, "amountMinor" | "recordedAt" | "kind" | "original"> & { amountMinor: number; createdAt: Date | string }

export function toBotExpense(row: ExpenseRow): BotExpense {
  const { note, original } = splitOriginal(row.note, row.currency)
  return {
    id: row.id,
    kind: row.amountMinor > 0 ? "income" : "expense",
    amountMinor: Math.abs(row.amountMinor),
    currency: row.currency,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    note,
    original,
    occurredOn: row.occurredOn,
    recordedAt: new Date(row.createdAt).toISOString(),
    accountId: row.accountId,
    accountName: row.accountName,
  }
}

export type BotCategory = {
  id: string
  name: string
  parentId: string | null
  parentName: string | null
  color: string
  /** Expenses in it over the last 90 days. */
  uses: number
}

export type CategoryUsage = { categoryId: string; uses: number; lastUsedAt: string }

/**
 * Expense categories for the bot's picker: most used in the last 90 days
 * first (ties: most recently used), then the rest by name.
 */
export function rankCategories<T extends { id: string; name: string }>(
  categories: T[],
  usage: CategoryUsage[],
): (T & { uses: number })[] {
  const by = new Map(usage.map((u) => [u.categoryId, u]))
  const last = (id: string) => by.get(id)?.lastUsedAt ?? ""
  return categories
    .map((c) => ({ ...c, uses: by.get(c.id)?.uses ?? 0 }))
    .sort((a, b) => b.uses - a.uses || last(b.id).localeCompare(last(a.id)) || a.name.localeCompare(b.name))
}

/** Totals spent per currency, e.g. { CZK: 125000 }. */
export type CurrencyTotals = Record<string, number>

// ---------------------------------------------------------------------------
// Other currencies: the original amount at the end of the note
// ---------------------------------------------------------------------------

/** Budget's note limit (createTransactionInput). */
export const NOTE_MAX = 500

const ORIGINAL_RE = /(?:^| · )(\d{1,13})\.(\d{2}) ([A-Z]{3})$/
/** The same suffix as a Postgres regex, to look past it when matching notes. */
export const ORIGINAL_NOTE_SQL = "(^| · )[0-9]{1,13}\\.[0-9]{2} [A-Z]{3}$"

/** "12.00 EUR": always two decimals and no grouping, so it reads back exactly. */
export function originalText({ amountMinor, currency }: OriginalAmount): string {
  return `${Math.floor(amountMinor / 100)}.${String(amountMinor % 100).padStart(2, "0")} ${currency}`
}

/** The note as stored: "lunch · 12.00 EUR" (or just "12.00 EUR"); the plain note without an original. */
export function withOriginal(note: string, original: OriginalAmount | null): string {
  const text = note.trim()
  if (!original) return text.slice(0, NOTE_MAX)
  const suffix = originalText(original)
  if (!text) return suffix
  return `${text.slice(0, NOTE_MAX - suffix.length - 3).trimEnd()} · ${suffix}`
}

/**
 * Reads a stored note back: the note itself, and the original amount at its
 * end when there is one in another currency than the transaction's.
 */
export function splitOriginal(stored: string, currency: string): { note: string; original: OriginalAmount | null } {
  const m = ORIGINAL_RE.exec(stored)
  if (!m || m[3] === currency) return { note: stored, original: null }
  const amountMinor = Number(m[1]) * 100 + Number(m[2])
  if (!amountMinor) return { note: stored, original: null }
  return { note: stored.slice(0, m.index), original: { amountMinor, currency: m[3]! } }
}

// ---------------------------------------------------------------------------
// Transfers: which account a word means
// ---------------------------------------------------------------------------

/**
 * The account a word names: by name (exact, then prefix, then a word of the
 * name; accents and case ignored, like quick add's @account), else by kind
 * ("savings" → the first savings account).
 */
export function findAccount<T extends { name: string; kind: string }>(accounts: T[], text: string): T | null {
  const byName = matchByName(accounts, text)
  if (byName) return byName
  const word = fold(text)
  return accounts.find((a) => a.kind === word) ?? null
}
