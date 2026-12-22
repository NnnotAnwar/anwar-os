import "server-only"
import { and, desc, eq, gt, gte, isNull, lt, lte, sql, type SQL } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { InternalApiError } from "@/core/internal-api"
import type { Tx } from "@/db"
import {
  budgetAccounts as a,
  budgetBotHeartbeats as hb,
  budgetCategories as c,
  budgetSettings as s,
  budgetTransactions as t,
} from "@/db/schema"
import { actions } from "../actions"
import { convertOn } from "../fx/convert"
import { rateBookFor } from "../fx/rates"
import { addDaysIso, monthOf, monthRange, parseIsoDate, todayIn } from "../lib/dates"
import { netByGroup, type InOut } from "../lib/net"
import { defaultAccountId, parseQuickAdd } from "../lib/quick-add"
import { BudgetInputError, type Account } from "../schema"
import {
  ORIGINAL_NOTE_SQL,
  rankCategories,
  toBotExpense,
  withOriginal,
  type BotCategory,
  type BotExpense,
  type CurrencyTotals,
  type EntryKind,
  type OriginalAmount,
} from "./lib"
import { limitForExpense, type BotLimit } from "./limits"

// What the expense bot (bots/expenses) can do in Budget, as the site owner.
// Writes go through the Budget module's own actions (createTransaction,
// updateTransaction, deleteTransactions, importTransactions, ensureSetup) and
// its quick-add parser; the reads here are the bot's views of the same tables.
// Every query runs inside asViewer(), so RLS scopes it to the owner.
//
// The bot logs spending and, since "+25000 salary", income: an entry of kind
// "expense" or "income". Lists, summaries and the picker order stay
// spending-only; a single entry (card, edit, undo) can be either.
//
// Other currencies: "12 eur lunch" goes into an open account in EUR when there
// is one; otherwise into the default account, converted at the ČNB rate of
// its day, with "12.00 EUR" kept at the end of the note (lib.ts, OriginalAmount).

/** Bot heartbeats older than this mean "not connected". The bot beats every 60 s. */
export const HEARTBEAT_STALE_MS = 3 * 60_000
/** "Frequent first" in the picker looks this far back. */
const USAGE_DAYS = 90

const isoDate = z.string().refine((v) => parseIsoDate(v) !== null, "Use a real date (YYYY-MM-DD).")
const spent = z.number().int().positive("The amount must be above zero.").max(1e13, "That amount is too large.")
const note = z.string().trim().max(500, "Keep the note under 500 characters.")
/** The currency the amount was typed in ("12 eur" → EUR); default: the account's. */
export const currencyCode = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a three-letter currency code, e.g. EUR.")
const entryKind = z.enum(["expense", "income"])

/** A spending transaction (money out, not a transfer leg). */
const isExpense = and(lt(t.amountMinor, 0), isNull(t.transferId))!
/** Money out or in that isn't a transfer leg: what a card can show, edit or undo. */
const isEntry = isNull(t.transferId)
const ofKind = (kind: EntryKind) => (kind === "income" ? and(gt(t.amountMinor, 0), isNull(t.transferId))! : isExpense)

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const expenseColumns = {
  id: t.id,
  amountMinor: t.amountMinor,
  currency: t.currency,
  categoryId: t.categoryId,
  categoryName: c.name,
  note: t.note,
  occurredOn: t.occurredOn,
  createdAt: t.createdAt,
  accountId: t.accountId,
  accountName: a.name,
}

async function selectExpenses(
  tx: Tx,
  where: SQL | undefined,
  { limit, offset = 0, newestFirst = true, only = isExpense }: { limit: number; offset?: number; newestFirst?: boolean; only?: SQL },
) {
  const order = newestFirst ? [desc(t.occurredOn), desc(t.createdAt), desc(t.id)] : [t.occurredOn, t.createdAt, t.id]
  const rows = await tx
    .select(expenseColumns)
    .from(t)
    .innerJoin(a, eq(a.id, t.accountId))
    .leftJoin(c, eq(c.id, t.categoryId))
    .where(and(only, where))
    .orderBy(...order)
    .limit(limit)
    .offset(offset)
  return rows.map(toBotExpense)
}

/** One expense or income entry (not a transfer leg), with its stored note (original amount included). */
async function findEntry(tx: Tx, id: string): Promise<{ entry: BotExpense; storedNote: string; tags: string[] } | null> {
  const [row] = await tx
    .select({ ...expenseColumns, tags: t.tags })
    .from(t)
    .innerJoin(a, eq(a.id, t.accountId))
    .leftJoin(c, eq(c.id, t.categoryId))
    .where(and(isEntry, eq(t.id, id)))
  if (!row) return null
  const { tags, ...rest } = row
  return { entry: toBotExpense(rest), storedNote: row.note, tags }
}

const GONE = "That expense doesn't exist any more."

async function requireEntry(id: string) {
  const row = await asViewer((tx) => findEntry(tx, id))
  if (!row) throw new InternalApiError(404, "gone", GONE)
  return row
}

const requireExpense = async (id: string): Promise<BotExpense> => (await requireEntry(id)).entry

async function baseCurrency(tx: Tx): Promise<string> {
  const [row] = await tx.select({ currency: s.baseCurrency }).from(s).limit(1)
  return row?.currency ?? "CZK"
}

/**
 * Spent per currency today and in the current month, and received this month
 * (in the owner's timezone; transfers left out), counted like Budget's
 * overview (lib/net.ts): a category's amounts net out over the period, so a
 * refund lowers what its category spent. Other currencies count in the base
 * currency at the ČNB rate of their day, like Budget's own reports; one without a rate stays in its own currency.
 */
export async function runningTotals(
  timezone: string,
): Promise<{ today: string; month: string; day: CurrencyTotals; monthTotals: CurrencyTotals; monthIncome: CurrencyTotals }> {
  const today = todayIn(timezone)
  const month = monthOf(today)
  const { from, to } = monthRange(month)
  const { base, rows } = await asViewer(async (tx) => {
    const base = await baseCurrency(tx)
    // Signed sums per currency, day and top-level category (subcategories
    // roll up); uncategorised money in and out apart. Other currencies one by
    // one: each converts and rounds on its own, as in the overview.
    const rows = await tx.execute<{ currency: string; day: string; category_id: string | null; amount: string }>(sql`
      select tr.currency, tr.occurred_on::text as day, coalesce(cat.parent_id, cat.id) as category_id, sum(tr.amount_minor) as amount
      from budget_transactions tr
      left join budget_categories cat on cat.id = tr.category_id
      where tr.occurred_on between ${from} and ${to}
        and tr.transfer_id is null
      group by 1, 2, 3, case when tr.category_id is null then tr.amount_minor > 0 end,
               case when tr.currency = ${base} then null else tr.id end`)
    return { base, rows }
  })
  const foreign = rows.filter((r) => r.currency !== base)
  const book = foreign.length ? await rateBookFor(foreign.map((r) => ({ currency: r.currency, day: r.day })), base) : null
  const counted = rows.map((row) => {
    const minor = Number(row.amount)
    const converted = row.currency !== base && book ? convertOn(book, minor, row.currency, row.day, base) : null
    const keepsOwn = row.currency !== base && !converted
    return { day: row.day, group: keepsOwn ? row.currency : base, categoryId: row.category_id, amountMinor: converted ? converted.minor : minor }
  })
  const spent = (sums: Map<string, InOut>, side: keyof InOut): CurrencyTotals =>
    Object.fromEntries([...sums].filter(([, x]) => x[side]).map(([currency, x]) => [currency, x[side]]))
  const monthSums = netByGroup(counted)
  return {
    today,
    month,
    day: spent(netByGroup(counted.filter((r) => r.day === today)), "expenseMinor"),
    monthTotals: spent(monthSums, "expenseMinor"),
    monthIncome: spent(monthSums, "incomeMinor"),
  }
}

type Totals = Awaited<ReturnType<typeof runningTotals>>
const totalsJson = (x: Totals) => ({ today: x.today, month: x.month, day: x.day, monthTotals: x.monthTotals, monthIncome: x.monthIncome })

// ---------------------------------------------------------------------------
// Setup: accounts, categories, defaults
// ---------------------------------------------------------------------------

export type BotSetup = {
  timezone: string
  today: string
  defaultAccountId: string | null
  /** The default account's currency (CZK when there is no account yet). */
  currency: string
  accounts: Pick<Account, "id" | "name" | "kind" | "currency" | "balanceMinor">[]
  /** Expense categories, most used in the last 90 days first. */
  categories: BotCategory[]
  /** Income categories, most used in the last 90 days first. */
  incomeCategories: BotCategory[]
}

export async function setup(timezone: string): Promise<BotSetup> {
  await actions.ensureSetup.handler({})
  const today = todayIn(timezone)
  const [accounts, categories, usage] = await Promise.all([
    actions.listAccounts.handler({ includeArchived: false }),
    actions.listCategories.handler({ includeArchived: false }),
    asViewer((tx) =>
      tx
        .select({
          categoryId: t.categoryId,
          uses: sql<number>`count(*)::int`,
          lastUsedAt: sql<string>`max(${t.createdAt})::text`,
        })
        .from(t)
        .where(and(isEntry, gte(t.occurredOn, addDaysIso(today, -USAGE_DAYS)), sql`${t.categoryId} is not null`))
        .groupBy(t.categoryId),
    ),
  ])
  const names = new Map(categories.map((x) => [x.id, x.name]))
  const ranked = (kind: EntryKind) =>
    rankCategories(
      categories
        .filter((x) => x.kind === kind)
        .map((x) => ({
          id: x.id,
          name: x.name,
          parentId: x.parentId,
          parentName: x.parentId ? (names.get(x.parentId) ?? null) : null,
          color: x.color,
        })),
      usage.map((u) => ({ categoryId: u.categoryId!, uses: u.uses, lastUsedAt: u.lastUsedAt })),
    )
  const defaultId = defaultAccountId(accounts)
  return {
    timezone,
    today,
    defaultAccountId: defaultId,
    currency: accounts.find((x) => x.id === defaultId)?.currency ?? "CZK",
    accounts: accounts.map(({ id, name, kind, currency, balanceMinor }) => ({ id, name, kind, currency, balanceMinor })),
    categories: ranked("expense"),
    incomeCategories: ranked("income"),
  }
}

export async function accountFor(requested: string | null | undefined, preloaded?: Account[]): Promise<string> {
  const accounts = preloaded ?? (await actions.listAccounts.handler({ includeArchived: false }))
  if (requested) {
    if (!accounts.some((x) => x.id === requested)) throw new InternalApiError(422, "no_account", "That account doesn't exist any more.")
    return requested
  }
  const id = defaultAccountId(accounts)
  if (!id) throw new InternalApiError(422, "no_account", "Add an account in Budget first.")
  return id
}

async function checkCategory(categoryId: string | null, kind: EntryKind = "expense") {
  if (!categoryId) return
  const [row] = await asViewer((tx) => tx.select({ kind: c.kind, archived: c.archived }).from(c).where(eq(c.id, categoryId)))
  if (!row || row.archived) throw new InternalApiError(422, "no_category", "That category doesn't exist any more.")
  if (row.kind !== kind) throw new InternalApiError(422, "no_category", kind === "income" ? "Pick an income category." : "Pick a spending category.")
}

/** Budget's own errors ("That account or category doesn't exist any more.") reach the bot as 422s. */
export async function budget<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (error instanceof BudgetInputError) throw new InternalApiError(422, "rejected", error.message)
    throw error
  }
}

// ---------------------------------------------------------------------------
// Other currencies
// ---------------------------------------------------------------------------

/** `amountMinor` of `from` in `to` at the ČNB rate of `day` (Budget's rule, fx/convert.ts). */
async function convertAmount(amountMinor: number, from: string, to: string, day: string): Promise<number> {
  const book = await rateBookFor([{ currency: from, day }], to)
  const result = convertOn(book, amountMinor, from, day, to)
  if (!result) {
    throw new InternalApiError(422, "no_rate", `There's no ČNB rate for ${from} right now. Try again later, or send the amount in ${to}.`)
  }
  return result.minor
}

type Placement = { accountId: string; amountMinor: number; original: OriginalAmount | null }

/**
 * Where an amount typed in `currency` goes: the chosen account when it is in
 * that currency; else (unless the account was named) the first open account in
 * that currency; else the chosen account, converted, keeping the original.
 */
async function place(
  amountMinor: number,
  currency: string | undefined,
  { accountId, named, accounts, day }: { accountId: string; named: boolean; accounts: Account[]; day: string },
): Promise<Placement> {
  const account = accounts.find((x) => x.id === accountId)
  if (!currency || !account || account.currency === currency) return { accountId, amountMinor, original: null }
  const inCurrency = named ? undefined : accounts.find((x) => x.currency === currency)
  if (inCurrency) return { accountId: inCurrency.id, amountMinor, original: null }
  return { accountId, amountMinor: await convertAmount(amountMinor, currency, account.currency, day), original: { amountMinor, currency } }
}

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

export const quickInput = z.object({
  /** One line as typed: "250 food lunch", "89,90 coffee yesterday", "coffee 250". */
  text: z.string().trim().min(1, "Send an amount, e.g. 250 coffee.").max(300),
  /** true: when no category is clear, save nothing and say so (the bot then shows its picker). */
  requireCategory: z.boolean().default(true),
  accountId: z.uuid().nullable().optional(),
  currency: currencyCode.optional(),
  /** "income": money in ("+25000 salary"), matched among income categories. */
  kind: entryKind.default("expense"),
})

export type QuickResult =
  | { status: "created"; expense: BotExpense; totals: ReturnType<typeof totalsJson>; limit: BotLimit | null; matchedBy: "name" | "note" | null }
  | { status: "needs_category"; draft: { kind: EntryKind; amountMinor: number; note: string; occurredOn: string; currency: string } }

/** The category of this kind the owner filed this exact note under most often (case-insensitive), if any. */
async function learnedCategory(tx: Tx, noteText: string, kind: EntryKind): Promise<string | null> {
  if (!noteText) return null
  const [row] = await tx
    .select({ categoryId: t.categoryId })
    .from(t)
    .innerJoin(c, eq(c.id, t.categoryId))
    .where(
      and(
        ofKind(kind),
        eq(c.kind, kind),
        eq(c.archived, false),
        // "lunch · 12.00 EUR" was "lunch" too.
        sql`lower(regexp_replace(${t.note}, ${ORIGINAL_NOTE_SQL}, '')) = lower(${noteText})`,
      ),
    )
    .groupBy(t.categoryId)
    .orderBy(sql`count(*) desc`, sql`max(${t.createdAt}) desc`)
    .limit(1)
  return row?.categoryId ?? null
}

/**
 * Parses one line with Budget's quick-add parser, restricted to one kind
 * (spending unless kind is "income"): the category from the words after the
 * amount, else the one this note was filed under before. Creates the entry, or
 * with requireCategory and nothing clear, returns the parsed draft for the
 * bot's category picker.
 */
export async function quickAdd(input: z.infer<typeof quickInput>, timezone: string): Promise<QuickResult> {
  // The first thing a new owner may ever do in Budget: seed its defaults (a no-op afterwards).
  await actions.ensureSetup.handler({})
  const today = todayIn(timezone)
  const [accounts, categories] = await Promise.all([
    actions.listAccounts.handler({ includeArchived: false }),
    actions.listCategories.handler({ includeArchived: false }),
  ])
  const accountId = await accountFor(input.accountId, accounts)
  const parsed = parseQuickAdd(input.text, {
    categories: categories.filter((x) => x.kind === input.kind),
    accounts,
    today,
    defaultAccountId: accountId,
  })
  if (!parsed.ok) throw new InternalApiError(400, "invalid_input", parsed.error)
  if (input.kind === "expense" && parsed.amountMinor > 0) throw new InternalApiError(422, "not_expense", "The bot logs spending. Add income in Budget.")

  let categoryId = parsed.categoryId
  let matchedBy: "name" | "note" | null = categoryId ? "name" : null
  if (!categoryId) {
    categoryId = await asViewer((tx) => learnedCategory(tx, parsed.note, input.kind))
    if (categoryId) matchedBy = "note"
  }
  const amountMinor = Math.abs(parsed.amountMinor)
  const target = parsed.accountId ?? accountId
  if (!categoryId && input.requireCategory) {
    const account = accounts.find((x) => x.id === target)
    return {
      status: "needs_category",
      draft: { kind: input.kind, amountMinor, note: parsed.note, occurredOn: parsed.occurredOn, currency: input.currency ?? account?.currency ?? "CZK" },
    }
  }
  const named = Boolean(input.accountId) || target !== accountId
  const placed = await place(amountMinor, input.currency, { accountId: target, named, accounts, day: parsed.occurredOn })
  const entry = await insertEntry({ ...placed, kind: input.kind, categoryId, note: parsed.note, occurredOn: parsed.occurredOn, tags: parsed.tags }, timezone)
  return { status: "created", matchedBy, ...entry }
}

export const createInput = z.object({
  amountMinor: spent,
  categoryId: z.uuid().nullable().default(null),
  note: note.default(""),
  /** Default: today in the owner's timezone. */
  occurredOn: isoDate.optional(),
  accountId: z.uuid().nullable().optional(),
  currency: currencyCode.optional(),
  kind: entryKind.default("expense"),
})

export async function create(input: z.infer<typeof createInput>, timezone: string) {
  await checkCategory(input.categoryId, input.kind)
  const accounts = await actions.listAccounts.handler({ includeArchived: false })
  const accountId = await accountFor(input.accountId, accounts)
  const occurredOn = input.occurredOn ?? todayIn(timezone)
  const placed = await place(input.amountMinor, input.currency, { accountId, named: Boolean(input.accountId), accounts, day: occurredOn })
  return insertEntry({ ...placed, kind: input.kind, categoryId: input.categoryId, note: input.note, occurredOn }, timezone)
}

async function insertEntry(
  input: Placement & { kind: EntryKind; categoryId: string | null; note: string; occurredOn: string; tags?: string[] },
  timezone: string,
): Promise<{ expense: BotExpense; totals: ReturnType<typeof totalsJson>; limit: BotLimit | null }> {
  const { id } = await budget(() =>
    actions.createTransaction.handler({
      accountId: input.accountId,
      categoryId: input.categoryId,
      amountMinor: input.kind === "income" ? input.amountMinor : -input.amountMinor,
      occurredOn: input.occurredOn,
      note: withOriginal(input.note, input.original),
      tags: input.tags ?? [],
    }),
  )
  const [expense, totals] = await Promise.all([requireExpense(id), runningTotals(timezone)])
  // The category's monthly limit as it stands now ("Food: 800 of 6 000 left").
  return { expense, totals: totalsJson(totals), limit: await limitFor(expense) }
}

const limitFor = (entry: BotExpense) => (entry.kind === "expense" ? limitForExpense(entry) : Promise.resolve(null))

// ---------------------------------------------------------------------------
// One entry: get, update, delete
// ---------------------------------------------------------------------------

export const idQuery = z.object({ id: z.uuid("Not an expense id.") })

export async function getExpense(id: string, timezone: string) {
  const [expense, totals] = await Promise.all([requireExpense(id), runningTotals(timezone)])
  return { expense, totals: totalsJson(totals) }
}

export const updateInput = z
  .object({
    id: z.uuid("Not an expense id."),
    amountMinor: spent.optional(),
    /**
     * The currency amountMinor is in. Default: the original one for an entry
     * kept in another currency (so "15" edits 12 EUR to 15 EUR), else the account's.
     */
    currency: currencyCode.optional(),
    /** null = uncategorised. */
    categoryId: z.uuid().nullable().optional(),
    /** "" clears it. */
    note: note.optional(),
    occurredOn: isoDate.optional(),
  })
  .refine((v) => v.amountMinor !== undefined || v.categoryId !== undefined || v.note !== undefined || v.occurredOn !== undefined, "Nothing to change.")

export async function updateExpense(input: z.infer<typeof updateInput>, timezone: string) {
  const { entry: current, tags } = await requireEntry(input.id)
  if (input.categoryId !== undefined) await checkCategory(input.categoryId, current.kind)
  const occurredOn = input.occurredOn ?? current.occurredOn
  let amountMinor = current.amountMinor
  let original = current.original
  if (input.amountMinor !== undefined) {
    const typed = input.currency ?? current.original?.currency ?? current.currency
    if (typed === current.currency) {
      amountMinor = input.amountMinor
      original = null
    } else {
      amountMinor = await convertAmount(input.amountMinor, typed, current.currency, occurredOn)
      original = { amountMinor: input.amountMinor, currency: typed }
    }
  }
  await budget(() =>
    actions.updateTransaction.handler({
      id: input.id,
      accountId: current.accountId,
      categoryId: input.categoryId !== undefined ? input.categoryId : current.categoryId,
      amountMinor: current.kind === "income" ? amountMinor : -amountMinor,
      occurredOn,
      note: withOriginal(input.note ?? current.note, original),
      tags,
    }),
  )
  const updated = await getExpense(input.id, timezone)
  return { ...updated, limit: await limitFor(updated.expense) }
}

/** Deletes one entry; returns it as it was (for the bot's "Removed" line). */
export async function deleteExpense(id: string, timezone: string) {
  const expense = await requireExpense(id)
  const { deleted } = await actions.deleteTransactions.handler({ ids: [id] })
  if (!deleted) throw new InternalApiError(404, "gone", GONE)
  return { expense, totals: totalsJson(await runningTotals(timezone)) }
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export const recentInput = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(8),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
})

/** A page of expenses, newest first (by day, then when recorded), and how many there are. */
export async function recent({ limit, offset }: z.infer<typeof recentInput>) {
  return asViewer(async (tx) => {
    const [items, [count]] = await Promise.all([
      selectExpenses(tx, undefined, { limit, offset }),
      tx.select({ n: sql<number>`count(*)::int` }).from(t).where(isExpense),
    ])
    return { items, total: count?.n ?? 0 }
  })
}

export const MAX_RANGE_ROWS = 5000

export const rangeInput = z
  .object({
    from: isoDate,
    to: isoDate,
    /** "all": income entries too (refunds net against spending, lib/net.ts); default: expenses only. */
    entries: z.enum(["expenses", "all"]).default("expenses"),
  })
  .refine((v) => v.from <= v.to, "from must not be after to.")
  .refine((v) => v.to <= addDaysIso(v.from, 400), "Ask for at most about a year at a time.")

/** An entry of a range, with what the bot needs to count it like Budget's overview (lib/net.ts). */
export type BotRangeEntry = BotExpense & {
  /** The top-level category (a subcategory's parent), where a refund nets against spending. */
  groupId: string | null
  groupName: string | null
  /** amountMinor in the base currency at the ČNB rate of its day (the same when it is in it); null without a rate. */
  baseAmountMinor: number | null
}

const parent = alias(c, "parent")

/**
 * Every expense (or with entries "all", every expense and income entry) with
 * occurredOn in [from, to] (inclusive), oldest first. The bot builds its
 * day/week/month summaries, comparisons and CSV from these.
 */
export async function range({ from, to, entries }: z.infer<typeof rangeInput>): Promise<{ items: BotRangeEntry[]; truncated: boolean; baseCurrency: string }> {
  const { base, rows } = await asViewer(async (tx) => ({
    base: await baseCurrency(tx),
    rows: await tx
      .select({ ...expenseColumns, groupId: sql<string | null>`coalesce(${parent.id}, ${c.id})`, groupName: sql<string | null>`coalesce(${parent.name}, ${c.name})` })
      .from(t)
      .innerJoin(a, eq(a.id, t.accountId))
      .leftJoin(c, eq(c.id, t.categoryId))
      .leftJoin(parent, eq(parent.id, c.parentId))
      .where(and(entries === "all" ? isEntry : isExpense, gte(t.occurredOn, from), lte(t.occurredOn, to)))
      .orderBy(t.occurredOn, t.createdAt, t.id)
      .limit(MAX_RANGE_ROWS + 1),
  }))
  const kept = rows.slice(0, MAX_RANGE_ROWS)
  const foreign = kept.filter((r) => r.currency !== base)
  const book = foreign.length ? await rateBookFor(foreign.map((r) => ({ currency: r.currency, day: r.occurredOn })), base) : null
  const items = kept.map(({ groupId, groupName, ...row }): BotRangeEntry => {
    const converted =
      row.currency === base ? row.amountMinor : book ? (convertOn(book, row.amountMinor, row.currency, row.occurredOn, base)?.minor ?? null) : null
    return { ...toBotExpense(row), groupId, groupName, baseAmountMinor: converted === null ? null : Math.abs(converted) }
  })
  return { items, truncated: rows.length > MAX_RANGE_ROWS, baseCurrency: base }
}

// ---------------------------------------------------------------------------
// Heartbeat
// ---------------------------------------------------------------------------

export const heartbeatInput = z.object({
  version: z.string().trim().min(1).max(80).default("dev"),
  startedAt: z.coerce.date(),
})

export async function heartbeat({ version, startedAt }: z.infer<typeof heartbeatInput>): Promise<void> {
  await asViewer(async (tx) => {
    const now = new Date()
    await tx
      .insert(hb)
      .values({ version, startedAt, lastBeatAt: now })
      .onConflictDoUpdate({ target: hb.ownerId, set: { version, startedAt, lastBeatAt: now } })
  })
}

export type BudgetBotStatus = {
  configured: boolean
  connected: boolean
  lastBeatAt: string | null
  version: string | null
  startedAt: string | null
}

/** The Bots panel: is the expense bot alive? Runs as the current viewer. */
export async function budgetBotStatus(now = new Date()): Promise<BudgetBotStatus> {
  const [row] = await asViewer((tx) => tx.select().from(hb).where(eq(hb.ownerId, sql`app.current_user_id()`)))
  return {
    configured: Boolean(process.env.BOT_EXPENSES_API_SECRET),
    connected: Boolean(row && now.getTime() - row.lastBeatAt.getTime() < HEARTBEAT_STALE_MS),
    lastBeatAt: row?.lastBeatAt.toISOString() ?? null,
    version: row?.version ?? null,
    startedAt: row?.startedAt.toISOString() ?? null,
  }
}
