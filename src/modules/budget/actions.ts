import "server-only"
import { and, asc, desc, eq, gte, inArray, isNull, lt, lte, ne, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import type { Tx } from "@/db"
import {
  budgetAccounts as a,
  budgetCategories as c,
  budgetGoals as g,
  budgetLimits as l,
  budgetPlans as p,
  budgetRecurring as r,
  budgetSettings as s,
  budgetTransactions as t,
} from "@/db/schema"
import { foldedLike, likeContains } from "@/lib/sql-like"
import { convertMinor, convertOn, FxTally, pickRate, unitRate, type RateBook } from "./fx/convert"
import { rateBookFor, rateDay, type FxNeed } from "./fx/rates"
import { amountQuery } from "./lib/amount-search"
import { dedupeKey, markDuplicates } from "./lib/csv"
import { formatMonth, monthOf, monthRange, shiftMonth, todayIn } from "./lib/dates"
import { moneyFlow, type FlowRow } from "./lib/flow"
import { limitStatus, monthPace, percentUsed } from "./lib/limits"
import { savingsRate } from "./lib/money"
import { netKey, splitNets } from "./lib/net"
import { actualMonths, comparePlan, netWorthByMonth, projectPlan, type ComparisonRow } from "./lib/projection"
import { defaultAccountId, parseQuickAdd } from "./lib/quick-add"
import { dueDates } from "./lib/recurring"
import { chargesBetween, dayRange, monthlyCost, nextCharge, totalsByCurrency, yearlyCost } from "./lib/subscriptions"
import {
  archiveInput,
  BudgetInputError,
  createAccountInput,
  createCategoryInput,
  createGoalInput,
  createRecurringInput,
  createTransactionInput,
  existingKeysInput,
  fxRateInput,
  idInput,
  idsInput,
  importInput,
  listTransactionsInput,
  moneyFlowInput,
  monthInput,
  overviewInput,
  planInput,
  quickAddInput,
  removeLimitInput,
  setActiveInput,
  setLimitInput,
  setSubscriptionInput,
  transferInput,
  upcomingPaymentsInput,
  updateAccountInput,
  updateCategoryInput,
  updateGoalInput,
  updateRecurringInput,
  updateTransactionInput,
  type Account,
  type Category,
  type CategoryLimit,
  type CategoryTotal,
  type FxRateResult,
  type Goal,
  type LimitsData,
  type MoneyFlowData,
  type MoneyFlowPeriod,
  type Overview,
  type PlanRow,
  type Recurring,
  type SubscriptionItem,
  type SubscriptionsData,
  type Transaction,
  type UpcomingPayment,
} from "./schema"

// ---------------------------------------------------------------------------
// Defaults, seeded once per user (on the first visit) by ensureSetup.
// ---------------------------------------------------------------------------

const DEFAULT_CATEGORIES: { name: string; kind: "income" | "expense"; color: string }[] = [
  { name: "Food", kind: "expense", color: "teal" },
  { name: "Eating out", kind: "expense", color: "orange" },
  { name: "Housing", kind: "expense", color: "accent-700" },
  { name: "Utilities", kind: "expense", color: "slate" },
  { name: "Transport", kind: "expense", color: "sky" },
  { name: "Health", kind: "expense", color: "fuchsia" },
  { name: "Shopping", kind: "expense", color: "amber" },
  { name: "Fun", kind: "expense", color: "accent-300" },
  { name: "Subscriptions", kind: "expense", color: "accent-500" },
  { name: "Travel", kind: "expense", color: "sky" },
  { name: "Gifts", kind: "expense", color: "fuchsia" },
  { name: "Education", kind: "expense", color: "teal" },
  { name: "Other", kind: "expense", color: "slate" },
  { name: "Salary", kind: "income", color: "accent-500" },
  { name: "Side income", kind: "income", color: "teal" },
  { name: "Interest", kind: "income", color: "accent-300" },
  { name: "Refunds", kind: "income", color: "slate" },
  { name: "Other income", kind: "income", color: "slate" },
]

async function viewerToday() {
  const viewer = await requireViewer()
  return todayIn(viewer.timezone)
}

/** Seeds settings, default categories and one account the first time; a no-op afterwards. */
async function seedIfNew(tx: Tx): Promise<boolean> {
  const inserted = await tx.execute<{ id: string }>(
    sql`insert into budget_settings (base_currency) values ('CZK') on conflict (owner_id) do nothing returning id`,
  )
  if (inserted.length === 0) return false
  await tx.insert(c).values(DEFAULT_CATEGORIES).onConflictDoNothing()
  const [existing] = await tx.select({ id: a.id }).from(a).limit(1)
  if (!existing) await tx.insert(a).values({ name: "Main account", kind: "bank", currency: "CZK" })
  return true
}

async function baseCurrency(tx: Tx) {
  const [row] = await tx.select({ currency: s.baseCurrency }).from(s).limit(1)
  return row?.currency ?? "CZK"
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

const notTransfer = isNull(t.transferId)

async function loadAccounts(tx: Tx, includeArchived: boolean): Promise<Account[]> {
  const rows = await tx
    .select({
      id: a.id,
      name: a.name,
      kind: a.kind,
      currency: a.currency,
      openingBalanceMinor: a.openingBalanceMinor,
      openedOn: a.openedOn,
      archived: a.archived,
      sum: sql<string>`coalesce(sum(${t.amountMinor}), 0)`,
      count: sql<number>`count(${t.id})::int`,
    })
    .from(a)
    .leftJoin(t, eq(t.accountId, a.id))
    .where(includeArchived ? undefined : eq(a.archived, false))
    .groupBy(a.id)
    .orderBy(asc(a.archived), asc(a.name))
  return rows.map(({ sum, count, ...row }) => ({
    ...row,
    balanceMinor: row.openingBalanceMinor + Number(sum),
    transactionCount: count,
  }))
}

async function loadCategories(tx: Tx, includeArchived: boolean): Promise<Category[]> {
  const rows = await tx
    .select({
      id: c.id,
      name: c.name,
      kind: c.kind,
      parentId: c.parentId,
      color: c.color,
      archived: c.archived,
      // Spelled out: drizzle renders ${c.id} unqualified here, which would bind to x.id.
      count: sql<number>`(select count(*)::int from budget_transactions x where x.category_id = budget_categories.id)`,
    })
    .from(c)
    .where(includeArchived ? undefined : eq(c.archived, false))
    .orderBy(asc(c.kind), asc(c.name))
  return rows.map(({ count, ...row }) => ({ ...row, transactionCount: count }))
}

const transactionColumns = {
  id: t.id,
  accountId: t.accountId,
  accountName: a.name,
  currency: t.currency,
  categoryId: t.categoryId,
  categoryName: c.name,
  categoryColor: c.color,
  amountMinor: t.amountMinor,
  occurredOn: t.occurredOn,
  note: t.note,
  tags: t.tags,
  recurringId: t.recurringId,
  transferId: t.transferId,
}

async function loadTransactions(tx: Tx, input: z.infer<typeof listTransactionsInput>): Promise<Transaction[]> {
  const range = input.month ? monthRange(input.month) : null
  const from = input.from ?? range?.from
  const to = input.to ?? range?.to
  const pattern = input.query ? likeContains(input.query) : null
  // "250" also finds the amount (abs(amount_minor) is indexed: db/modules/search.sql).
  const amount = input.query ? amountQuery(input.query) : null
  return tx
    .select(transactionColumns)
    .from(t)
    .innerJoin(a, eq(a.id, t.accountId))
    .leftJoin(c, eq(c.id, t.categoryId))
    .where(
      and(
        from ? gte(t.occurredOn, from) : undefined,
        to ? lte(t.occurredOn, to) : undefined,
        input.accountId ? eq(t.accountId, input.accountId) : undefined,
        input.categoryId ? or(eq(t.categoryId, input.categoryId), eq(c.parentId, input.categoryId)) : undefined,
        input.uncategorized ? isNull(t.categoryId) : undefined,
        pattern
          ? or(
              foldedLike(t.note, pattern),
              foldedLike(c.name, pattern),
              sql`exists (select 1 from unnest(${t.tags}) tag where app.search_fold(tag) like app.search_fold(${pattern}))`,
              amount
                ? and(
                    sql`abs(${t.amountMinor}) between ${amount.min} and ${amount.max}`,
                    amount.sign === "-" ? sql`${t.amountMinor} < 0` : amount.sign === "+" ? sql`${t.amountMinor} > 0` : undefined,
                  )
                : undefined,
            )
          : undefined,
      ),
    )
    .orderBy(desc(t.occurredOn), desc(t.createdAt))
    .limit(input.limit)
}

/** A transaction in another currency than the base, for converting it outside the viewer's transaction. */
type ForeignRow = {
  currency: string
  day: string
  amount: number
  /** Top-level category (subcategories rolled up), or null. */
  categoryId: string | null
  name: string | null
  color: string | null
}

async function readOverview(tx: Tx, month: string, throughDay?: number) {
  const base = await baseCurrency(tx)
  const range = monthRange(month)
  const from = range.from
  const to = throughDay && throughDay < Number(range.to.slice(8)) ? `${month}-${String(throughDay).padStart(2, "0")}` : range.to

  const [totals, nets, foreign, accounts] = await Promise.all([
    tx
      .select({ count: sql<number>`count(*)::int` })
      .from(t)
      .where(and(gte(t.occurredOn, from), lte(t.occurredOn, to), notTransfer)),
    // Each category's net (lib/net.ts), subcategories rolled up into their
    // parent; uncategorised money in and out apart.
    tx.execute<{ id: string | null; name: string | null; color: string | null; amount: string }>(sql`
      select coalesce(parent.id, cat.id) as id,
             coalesce(parent.name, cat.name) as name,
             coalesce(parent.color, cat.color) as color,
             sum(tr.amount_minor) as amount
      from budget_transactions tr
      left join budget_categories cat on cat.id = tr.category_id
      left join budget_categories parent on parent.id = cat.parent_id
      where tr.occurred_on between ${from} and ${to}
        and tr.transfer_id is null
        and tr.currency = ${base}
      group by 1, 2, 3, case when tr.category_id is null then tr.amount_minor > 0 end`),
    // Other currencies one by one: each converts at its own day's rate.
    tx.execute<{ currency: string; day: string; amount: string; id: string | null; name: string | null; color: string | null }>(sql`
      select tr.currency, tr.occurred_on::text as day, tr.amount_minor as amount,
             coalesce(parent.id, cat.id) as id,
             coalesce(parent.name, cat.name) as name,
             coalesce(parent.color, cat.color) as color
      from budget_transactions tr
      left join budget_categories cat on cat.id = tr.category_id
      left join budget_categories parent on parent.id = cat.parent_id
      where tr.occurred_on between ${from} and ${to}
        and tr.transfer_id is null
        and tr.currency <> ${base}`),
    loadAccounts(tx, false),
  ])
  const [sum] = totals
  return {
    base,
    count: sum?.count ?? 0,
    nets: nets.map((row) => ({ id: row.id, name: row.name, color: row.color, amountMinor: Number(row.amount) })),
    foreign: foreign.map(
      (row): ForeignRow => ({ currency: row.currency, day: row.day, amount: Number(row.amount), categoryId: row.id, name: row.name, color: row.color }),
    ),
    accounts,
  }
}

/** Accounts with their balance in the base currency at the latest rate (`today`). */
function withBaseBalances(accounts: Account[], base: string, today: string, book: RateBook): Account[] {
  return accounts.map((acc) => {
    if (acc.currency === base) return acc
    const day = rateDay(today)
    const result = convertOn(book, acc.balanceMinor, acc.currency, day, base)
    return { ...acc, baseBalance: result && { minor: result.minor, currency: base, rateOn: result.rateOn, approximate: result.approximate } }
  })
}

const accountNeeds = (accounts: Account[], base: string, today: string): FxNeed[] =>
  accounts.filter((acc) => acc.currency !== base).map((acc) => ({ currency: acc.currency, day: today }))

/**
 * The month's totals in the base currency. Amounts in other currencies are
 * converted at the ČNB rate of their own day (fx/convert.ts); what can't be
 * converted stays apart in otherCurrencies, out of the totals.
 */
async function loadOverview(month: string, today: string, throughDay?: number): Promise<Overview> {
  const raw = await asViewer((tx) => readOverview(tx, month, throughDay))
  const { base } = raw
  const book = await rateBookFor([...raw.foreign.map((r) => ({ currency: r.currency, day: r.day })), ...accountNeeds(raw.accounts, base, today)], base)
  const fx = new FxTally(book, base)

  // Signed nets per category (lib/net.ts): a refund lowers its category's spending.
  const categories = new Map<string, CategoryTotal>()
  const addNet = (row: { id: string | null; name: string | null; color: string | null }, amountMinor: number) => {
    const key = netKey(row.id, amountMinor)
    const current = categories.get(key)
    if (current) current.amountMinor += amountMinor
    else categories.set(key, { id: row.id, name: row.name ?? "Uncategorised", color: row.color, amountMinor })
  }
  for (const row of raw.nets) addNet(row, row.amountMinor)

  // The per-currency notes net the same way: each category within its currency.
  const foreignNets = new Map<string, { currency: string; amountMinor: number; baseMinor: number | null }>()
  for (const row of raw.foreign) {
    const minor = fx.convert(row.amount, row.currency, row.day)
    if (minor !== null) addNet({ id: row.categoryId, name: row.name, color: row.color }, minor)
    const key = `${row.currency} ${minor === null ? "left" : "in"} ${netKey(row.categoryId, row.amount)}`
    const net = foreignNets.get(key) ?? { currency: row.currency, amountMinor: 0, baseMinor: minor === null ? null : 0 }
    net.amountMinor += row.amount
    if (net.baseMinor !== null && minor !== null) net.baseMinor += minor
    foreignNets.set(key, net)
  }
  const converted = new Map<string, Overview["convertedCurrencies"][number]>()
  const unconverted = new Map<string, Overview["otherCurrencies"][number]>()
  for (const { currency, amountMinor, baseMinor } of foreignNets.values()) {
    if (baseMinor === null) {
      if (!amountMinor) continue
      const left = unconverted.get(currency) ?? { currency, incomeMinor: 0, expenseMinor: 0 }
      if (amountMinor > 0) left.incomeMinor += amountMinor
      else left.expenseMinor -= amountMinor
      unconverted.set(currency, left)
      continue
    }
    // The side follows the converted net, as in the totals.
    if (!baseMinor) continue
    const sum = converted.get(currency) ?? { currency, incomeMinor: 0, expenseMinor: 0, baseIncomeMinor: 0, baseExpenseMinor: 0 }
    if (baseMinor > 0) {
      sum.incomeMinor += amountMinor
      sum.baseIncomeMinor += baseMinor
    } else {
      sum.expenseMinor -= amountMinor
      sum.baseExpenseMinor -= baseMinor
    }
    converted.set(currency, sum)
  }

  const { spending, incomeMinor: income, expenseMinor: expense } = splitNets(categories.values())
  const byCurrency = (x: { currency: string }, y: { currency: string }) => x.currency.localeCompare(y.currency)
  return {
    month,
    today,
    baseCurrency: base,
    incomeMinor: income,
    expenseMinor: expense,
    netMinor: income - expense,
    savingsRate: savingsRate(income, expense),
    spending: spending.sort((x, y) => y.amountMinor - x.amountMinor),
    otherCurrencies: [...unconverted.values()].sort(byCurrency),
    convertedCurrencies: [...converted.values()].sort(byCurrency),
    fx: fx.note(),
    accounts: withBaseBalances(raw.accounts, base, today, book),
    transactionCount: raw.count,
  }
}

/**
 * A period's transactions for the money-flow chart: base-currency amounts
 * summed per category and sign, other currencies one by one (each converts at
 * its own day's rate). Transfers come along flagged; lib/flow.ts leaves them out.
 */
async function readFlowRows(tx: Tx, from: string, to: string) {
  const base = await baseCurrency(tx)
  const rows = await tx.execute<{
    currency: string
    day: string
    transfer: boolean
    amount: string
    cat_id: string | null
    cat_name: string | null
    cat_color: string | null
    parent_id: string | null
    parent_name: string | null
    parent_color: string | null
  }>(sql`
    select tr.currency,
           case when tr.currency = ${base} then ${from} else tr.occurred_on::text end as day,
           tr.transfer_id is not null as transfer,
           sum(tr.amount_minor) as amount,
           cat.id as cat_id, cat.name as cat_name, cat.color as cat_color,
           parent.id as parent_id, parent.name as parent_name, parent.color as parent_color
    from budget_transactions tr
    left join budget_categories cat on cat.id = tr.category_id
    left join budget_categories parent on parent.id = cat.parent_id
    where tr.occurred_on between ${from} and ${to}
    group by tr.currency, 2, 3, cat.id, cat.name, cat.color, parent.id, parent.name, parent.color,
             tr.amount_minor > 0,
             case when tr.currency = ${base} then null else tr.id end`)
  return {
    base,
    rows: rows.map(
      (r): FlowRow => ({
        amountMinor: Number(r.amount),
        currency: r.currency,
        day: r.day,
        transfer: r.transfer,
        category: r.cat_id ? { id: r.cat_id, name: r.cat_name ?? "", color: r.cat_color } : null,
        parent: r.parent_id ? { id: r.parent_id, name: r.parent_name ?? "", color: r.parent_color } : null,
      }),
    ),
  }
}

async function loadMoneyFlow(period: MoneyFlowPeriod, details: boolean, today: string, locale: string): Promise<MoneyFlowData> {
  const { from, to } = period.kind === "year" ? { from: `${period.year}-01-01`, to: `${period.year}-12-31` } : monthRange(period.month)
  const { base, rows } = await asViewer((tx) => readFlowRows(tx, from, to))
  const needs = rows.filter((r) => !r.transfer && r.currency !== base).map((r) => ({ currency: r.currency, day: r.day }))
  const book = await rateBookFor(needs, base)
  const periodLabel = period.kind === "year" ? String(period.year) : formatMonth(period.month, locale)
  return { ...moneyFlow(rows, { base, book, periodLabel, details }), period, from, to, today }
}

/**
 * Every top-level expense category with its limit (if any), this month's
 * spending (subcategories rolled up, in the base currency with other
 * currencies converted at each day's ČNB rate, transfers left out, refunds
 * taken off, never below zero: like the overview, lib/net.ts) and its average
 * over the three full months before `month`.
 */
async function loadLimits(month: string, today: string): Promise<LimitsData> {
  const { from, to } = monthRange(month)
  const avgFrom = monthRange(shiftMonth(month, -3)).from
  const avgTo = monthRange(shiftMonth(month, -1)).to
  const { base, rows, foreign } = await asViewer(async (tx) => {
    const base = await baseCurrency(tx)
    const [rows, foreign] = await Promise.all([readLimitRows(tx, base, from, to, avgFrom, avgTo), readForeignSpending(tx, base, avgFrom, to)])
    return { base, rows, foreign }
  })

  // Spending in other currencies, converted at each day's ČNB rate.
  const book = await rateBookFor(foreign.map((r) => ({ currency: r.currency, day: r.day })), base)
  const fx = new FxTally(book, base)
  const extra = new Map<string, { spent: number; earlier: number }>()
  for (const row of foreign) {
    const minor = fx.convert(-row.amount, row.currency, row.day)
    if (minor === null) continue
    const sums = extra.get(row.categoryId) ?? { spent: 0, earlier: 0 }
    if (row.day >= from) sums.spent += minor
    else sums.earlier += minor
    extra.set(row.categoryId, sums)
  }

  const items: CategoryLimit[] = []
  const withoutLimit: LimitsData["withoutLimit"] = []
  for (const row of rows) {
    const spentMinor = Math.max(0, Number(row.spent) + (extra.get(row.id)?.spent ?? 0))
    const averageMinor = Math.max(0, Math.round((Number(row.earlier) + (extra.get(row.id)?.earlier ?? 0)) / 3))
    if (row.limit_minor === null) {
      withoutLimit.push({ categoryId: row.id, name: row.name, color: row.color, averageMinor })
      continue
    }
    const limitMinor = Number(row.limit_minor)
    items.push({
      categoryId: row.id,
      name: row.name,
      color: row.color,
      limitMinor,
      spentMinor,
      leftMinor: limitMinor - spentMinor,
      percent: percentUsed(spentMinor, limitMinor),
      status: limitStatus(spentMinor, limitMinor),
      paceMinor: monthPace(spentMinor, month, today),
      averageMinor,
    })
  }
  // Fullest first (by the exact ratio), then by name.
  items.sort((x, y) => y.spentMinor / y.limitMinor - x.spentMinor / x.limitMinor || x.name.localeCompare(y.name))
  return { month, today, baseCurrency: base, items, withoutLimit, fx: fx.note() }
}

/** Categorised money in other currencies between two days (spending and its refunds), by top-level category. */
async function readForeignSpending(tx: Tx, base: string, from: string, to: string) {
  const rows = await tx.execute<{ category_id: string; currency: string; day: string; amount: string }>(sql`
    select coalesce(cat.parent_id, cat.id) as category_id, tr.currency, tr.occurred_on::text as day, tr.amount_minor as amount
    from budget_transactions tr
    join budget_categories cat on cat.id = tr.category_id
    where tr.occurred_on between ${from} and ${to}
      and tr.transfer_id is null
      and tr.currency <> ${base}`)
  return rows.map((r) => ({ categoryId: r.category_id, currency: r.currency, day: r.day, amount: Number(r.amount) }))
}

async function readLimitRows(tx: Tx, base: string, from: string, to: string, avgFrom: string, avgTo: string) {
  return tx.execute<{ id: string; name: string; color: string; limit_minor: string | null; spent: string; earlier: string }>(sql`
    with spent as (
      select coalesce(cat.parent_id, cat.id) as category_id,
             coalesce(-sum(tr.amount_minor) filter (where tr.occurred_on between ${from} and ${to}), 0) as spent,
             coalesce(-sum(tr.amount_minor) filter (where tr.occurred_on between ${avgFrom} and ${avgTo}), 0) as earlier
      from budget_transactions tr
      join budget_categories cat on cat.id = tr.category_id
      where tr.occurred_on between ${avgFrom} and ${to}
        and tr.transfer_id is null
        and tr.currency = ${base}
      group by 1
    )
    select c.id, c.name, c.color, lim.amount_minor as limit_minor,
           coalesce(spent.spent, 0) as spent, coalesce(spent.earlier, 0) as earlier
    from budget_categories c
    left join budget_limits lim on lim.category_id = c.id
    left join spent on spent.category_id = c.id
    where c.kind = 'expense' and c.parent_id is null and not c.archived
    order by c.name`)
}

async function loadRecurring(tx: Tx, where?: SQL): Promise<Recurring[]> {
  return tx
    .select({
      id: r.id,
      accountId: r.accountId,
      accountName: a.name,
      currency: r.currency,
      categoryId: r.categoryId,
      categoryName: c.name,
      amountMinor: r.amountMinor,
      note: r.note,
      tags: r.tags,
      freq: r.freq,
      interval: r.interval,
      startOn: r.startOn,
      nextDue: r.nextDue,
      endOn: r.endOn,
      active: r.active,
      subscription: r.subscription,
    })
    .from(r)
    .innerJoin(a, eq(a.id, r.accountId))
    .leftJoin(c, eq(c.id, r.categoryId))
    .where(where)
    .orderBy(desc(r.active), asc(r.nextDue), asc(r.note))
}

/** Throws a friendly error when a category id is set but its kind doesn't fit the parent rule. */
async function checkParent(tx: Tx, parentId: string | null, kind: string, selfId?: string) {
  if (!parentId) return
  if (parentId === selfId) throw new BudgetInputError("A category can't be its own parent.")
  const [parent] = await tx.select({ kind: c.kind, parentId: c.parentId }).from(c).where(eq(c.id, parentId))
  if (!parent) throw new BudgetInputError("That parent category doesn't exist.")
  if (parent.parentId) throw new BudgetInputError("Pick a top-level category as the parent.")
  if (parent.kind !== kind) throw new BudgetInputError("A subcategory must be the same kind as its parent.")
  if (selfId) {
    const [child] = await tx.select({ id: c.id }).from(c).where(eq(c.parentId, selfId)).limit(1)
    if (child) throw new BudgetInputError("This category has subcategories, so it has to stay top-level.")
  }
}

/**
 * Editing one leg of a transfer keeps the pair whole: the other leg gets the
 * opposite amount, the same date and note, and the two accounts must stay two
 * different ones in the same currency.
 */
async function mirrorTransferLeg(
  tx: Tx,
  id: string,
  transferId: string,
  fields: { accountId: string; amountMinor: number; occurredOn: string; note: string },
) {
  const [other] = await tx
    .select({ id: t.id, accountId: t.accountId })
    .from(t)
    .where(and(eq(t.transferId, transferId), ne(t.id, id)))
  if (!other) return
  if (other.accountId === fields.accountId) throw new BudgetInputError("Pick two different accounts.")
  const accounts = await tx
    .select({ currency: a.currency })
    .from(a)
    .where(inArray(a.id, [fields.accountId, other.accountId]))
  if (accounts.length === 2 && accounts[0]!.currency !== accounts[1]!.currency)
    throw new BudgetInputError("Transfers work between accounts in the same currency.")
  await tx
    .update(t)
    .set({ amountMinor: -fields.amountMinor, occurredOn: fields.occurredOn, note: fields.note })
    .where(eq(t.id, other.id))
}

function friendly(error: unknown): never {
  const code = (error as { code?: string; cause?: { code?: string } })?.cause?.code ?? (error as { code?: string })?.code
  if (code === "23505") throw new BudgetInputError("Something with that name already exists.")
  if (code === "23503") throw new BudgetInputError("That account or category doesn't exist any more.")
  throw error
}

// ---------------------------------------------------------------------------
// The module's operations. Descriptions are written for an LLM caller.
// Amounts are integer minor units (1 CZK = 100); negative = money out.
// ---------------------------------------------------------------------------

export const actions = {
  ensureSetup: defineAction({
    description:
      "Prepare the budget for first use: creates the user's settings, a default set of income and expense categories and one 'Main account' (CZK). Safe to call repeatedly; returns true only the first time.",
    kind: "write",
    input: z.object({}),
    handler: (): Promise<boolean> => asViewer(seedIfNew),
  }),

  overview: defineAction({
    description:
      "Summary of one month (default: the current month in the user's timezone): income, spending and net in the base currency (transfers between own accounts excluded), savings rate in percent, spending per top-level category, and every open account with its balance (baseBalance: in the base currency at the latest rate). Amounts in other currencies are included, converted at the Czech National Bank (ČNB) rate of each transaction's day (convertedCurrencies lists them; fx tells the newest rate date and whether an older rate had to stand in). otherCurrencies holds only what couldn't be converted (no rate); it is not in the totals. With throughDay, only days 1..throughDay of the month count (month-to-date).",
    kind: "read",
    input: overviewInput,
    handler: async ({ month, throughDay }): Promise<Overview> => {
      const today = await viewerToday()
      return loadOverview(month ?? monthOf(today), today, throughDay)
    },
  }),

  moneyFlow: defineAction({
    description:
      "Where a period's money came from and went, as a Sankey diagram's nodes and links: income per top-level category (and 'From savings' when spending was larger) → the period → spending per top-level category (and 'Saved' for what was left), optionally → subcategories. Default period: the current month; `year` gives a whole calendar year. Base currency; other currencies converted at the ČNB rate of each transaction's day (unconverted lists what had no rate); transfers between own accounts excluded; flows under 2.5 % of their side grouped into 'Other' (members lists them). Amounts are minor units.",
    kind: "read",
    input: moneyFlowInput,
    handler: async ({ month, year, details }): Promise<MoneyFlowData> => {
      const viewer = await requireViewer()
      const today = todayIn(viewer.timezone)
      const period: MoneyFlowPeriod = year !== undefined ? { kind: "year", year } : { kind: "month", month: month ?? monthOf(today) }
      return loadMoneyFlow(period, details, today, viewer.locale)
    },
  }),

  listTransactions: defineAction({
    description:
      "List transactions, newest first. Filter by month (YYYY-MM) or from/to dates, account, category (includes its subcategories), uncategorised only, or text in the note, category name or tags. amountMinor is signed: negative = spent, positive = received, in the transaction's own currency. A transaction in another currency than the base also has baseAmount: the amount in the base currency at the ČNB rate of its day (null when no rate is known).",
    kind: "read",
    input: listTransactionsInput,
    handler: async (input): Promise<Transaction[]> => {
      const { base, rows } = await asViewer(async (tx) => ({ base: await baseCurrency(tx), rows: await loadTransactions(tx, input) }))
      const foreign = rows.filter((row) => row.currency !== base)
      if (!foreign.length) return rows
      const book = await rateBookFor(foreign.map((row) => ({ currency: row.currency, day: row.occurredOn })), base)
      return rows.map((row) => {
        if (row.currency === base) return row
        const result = convertOn(book, row.amountMinor, row.currency, row.occurredOn, base)
        return { ...row, baseAmount: result && { minor: result.minor, currency: base, rateOn: result.rateOn, approximate: result.approximate } }
      })
    },
  }),

  fxRate: defineAction({
    description:
      "Exchange rate from the Czech National Bank (ČNB): what one unit of `currency` is worth in `to` (default: the budget's base currency) on `date` (default: today in the user's timezone). It is the day's ČNB fixing, or the latest fixing before it (ČNB fixes on working days only); currencies outside the daily fixing (e.g. KZT, UAH) use ČNB's monthly list of other currencies; non-CZK pairs are crossed through CZK. With amountMinor (minor units), also returns convertedMinor, rounded half away from zero. rateOn is the date of the rate used; approximate = an older rate stood in (ČNB unreachable). Null when no rate is known.",
    kind: "read",
    input: fxRateInput,
    handler: async (input): Promise<FxRateResult | null> => {
      const date = input.date ?? (await viewerToday())
      const to = input.to ?? (await asViewer(baseCurrency))
      const book = await rateBookFor([{ currency: input.currency, day: date }], to)
      const from = pickRate(book, input.currency, date)
      const target = pickRate(book, to, date)
      if (!from || !target) return null
      const dates = [from, target].filter((r) => r.source !== "identity").map((r) => r.rateOn).sort()
      return {
        currency: input.currency,
        to,
        date,
        rate: unitRate(from, target),
        rateOn: dates.at(-1) ?? date,
        source: from.source === "identity" ? target.source : from.source,
        approximate: from.approximate || target.approximate,
        ...(input.amountMinor !== undefined ? { amountMinor: input.amountMinor, convertedMinor: convertMinor(input.amountMinor, from, target) } : {}),
      }
    },
  }),

  getTransaction: defineAction({
    description: "Get one transaction by id, or null.",
    kind: "read",
    input: idInput,
    handler: ({ id }): Promise<Transaction | null> =>
      asViewer(async (tx) => {
        const [row] = await tx
          .select(transactionColumns)
          .from(t)
          .innerJoin(a, eq(a.id, t.accountId))
          .leftJoin(c, eq(c.id, t.categoryId))
          .where(eq(t.id, id))
        return row ?? null
      }),
  }),

  createTransaction: defineAction({
    description:
      "Record a transaction on an account. amountMinor is signed minor units (−25000 = spent 250.00; +4500000 = received 45,000.00). The currency is the account's. categoryId, note and tags are optional.",
    kind: "write",
    input: createTransactionInput,
    handler: (input): Promise<{ id: string }> =>
      asViewer(async (tx) => {
        try {
          const [row] = await tx.insert(t).values(input).returning({ id: t.id })
          return { id: row!.id }
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  quickAdd: defineAction({
    description:
      "Record a transaction from one line of text, e.g. '250 food lunch' (spent 250 in Food, note 'lunch'), '+45000 salary', '89,90 eating out @cash #coffee yesterday'. A bare number is spending unless the category is an income category. Returns the created transaction.",
    kind: "write",
    input: quickAddInput,
    handler: async ({ id, text, accountId, today: writtenOn }): Promise<Transaction> => {
      const today = writtenOn ?? (await viewerToday())
      return asViewer(async (tx) => {
        // Idempotent with a client-made id: a retried offline expense lands once.
        if (id) {
          const [existing] = await tx
            .select(transactionColumns)
            .from(t)
            .innerJoin(a, eq(a.id, t.accountId))
            .leftJoin(c, eq(c.id, t.categoryId))
            .where(eq(t.id, id))
          if (existing) return existing
        }
        const [accounts, categories] = await Promise.all([loadAccounts(tx, false), loadCategories(tx, false)])
        const parsed = parseQuickAdd(text, { categories, accounts, today, defaultAccountId: defaultAccountId(accounts, accountId) })
        if (!parsed.ok) throw new BudgetInputError(parsed.error)
        if (!parsed.accountId) throw new BudgetInputError("Add an account first.")
        const [row] = await tx
          .insert(t)
          .values({
            id,
            accountId: parsed.accountId,
            categoryId: parsed.categoryId,
            amountMinor: parsed.amountMinor,
            occurredOn: parsed.occurredOn,
            note: parsed.note,
            tags: parsed.tags,
          })
          .returning({ id: t.id })
        const [created] = await tx
          .select(transactionColumns)
          .from(t)
          .innerJoin(a, eq(a.id, t.accountId))
          .leftJoin(c, eq(c.id, t.categoryId))
          .where(eq(t.id, row!.id))
        return created!
      })
    },
  }),

  updateTransaction: defineAction({
    description:
      "Replace a transaction's account, category, signed amount, date, note and tags. On one leg of a transfer, the other leg follows: the opposite amount, the same date and note.",
    kind: "write",
    input: updateTransactionInput,
    handler: ({ id, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        try {
          const [current] = await tx.select({ transferId: t.transferId }).from(t).where(eq(t.id, id))
          if (!current) throw new BudgetInputError("That transaction doesn't exist any more.")
          if (current.transferId) await mirrorTransferLeg(tx, id, current.transferId, fields)
          const [row] = await tx.update(t).set(fields).where(eq(t.id, id)).returning({ id: t.id })
          if (!row) throw new BudgetInputError("That transaction doesn't exist any more.")
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  deleteTransactions: defineAction({
    description:
      "Permanently delete transactions by id. Deleting one leg of a transfer deletes both legs.",
    kind: "write",
    input: idsInput,
    handler: ({ ids }): Promise<{ deleted: number }> =>
      asViewer(async (tx) => {
        const legs = await tx
          .select({ transferId: t.transferId })
          .from(t)
          .where(and(inArray(t.id, ids), sql`${t.transferId} is not null`))
        const transferIds = legs.map((l) => l.transferId!).filter(Boolean)
        const deleted = await tx
          .delete(t)
          .where(or(inArray(t.id, ids), transferIds.length ? inArray(t.transferId, transferIds) : undefined))
          .returning({ id: t.id })
        return { deleted: deleted.length }
      }),
  }),

  transfer: defineAction({
    description:
      "Move money between two of the user's own accounts (same currency). Creates two linked transactions that reports leave out of income and spending.",
    kind: "write",
    input: transferInput,
    handler: (input): Promise<{ transferId: string }> =>
      asViewer(async (tx) => {
        if (input.fromAccountId === input.toAccountId) throw new BudgetInputError("Pick two different accounts.")
        const rows = await tx
          .select({ id: a.id, currency: a.currency })
          .from(a)
          .where(inArray(a.id, [input.fromAccountId, input.toAccountId]))
        if (rows.length !== 2) throw new BudgetInputError("Both accounts must exist.")
        if (rows[0]!.currency !== rows[1]!.currency)
          throw new BudgetInputError("Transfers work between accounts in the same currency.")
        const transferId = crypto.randomUUID()
        const note = input.note
        await tx.insert(t).values([
          { accountId: input.fromAccountId, amountMinor: -input.amountMinor, occurredOn: input.occurredOn, note, transferId },
          { accountId: input.toAccountId, amountMinor: input.amountMinor, occurredOn: input.occurredOn, note, transferId },
        ])
        return { transferId }
      }),
  }),

  // Accounts ----------------------------------------------------------------

  listAccounts: defineAction({
    description:
      "List the user's accounts (cash, bank, savings, investment) with currency, opening balance and current balance (opening + all transactions). An account in another currency than the base also has baseBalance: the balance in the base currency at the latest ČNB rate (null when no rate is known). Archived accounts only when asked.",
    kind: "read",
    input: z.object({ includeArchived: z.boolean().default(false) }),
    handler: async ({ includeArchived }): Promise<Account[]> => {
      const today = await viewerToday()
      const { base, accounts } = await asViewer(async (tx) => ({ base: await baseCurrency(tx), accounts: await loadAccounts(tx, includeArchived) }))
      const needs = accountNeeds(accounts, base, today)
      if (!needs.length) return accounts
      return withBaseBalances(accounts, base, today, await rateBookFor(needs, base))
    },
  }),

  createAccount: defineAction({
    description:
      "Add an account. kind is cash, bank, savings or investment; currency is an ISO code (default CZK); openingBalanceMinor is the balance on openedOn (default today).",
    kind: "write",
    input: createAccountInput,
    handler: async (input): Promise<{ id: string }> => {
      const openedOn = input.openedOn ?? (await viewerToday())
      return asViewer(async (tx) => {
        const [row] = await tx.insert(a).values({ ...input, openedOn }).returning({ id: a.id })
        return { id: row!.id }
      })
    },
  }),

  updateAccount: defineAction({
    description:
      "Rename an account or change its kind, currency, opening balance or opening date. Changing the currency relabels its transactions without converting amounts.",
    kind: "write",
    input: updateAccountInput,
    handler: ({ id, openedOn, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        await tx
          .update(a)
          .set({ ...fields, ...(openedOn ? { openedOn } : {}) })
          .where(eq(a.id, id))
      }),
  }),

  archiveAccount: defineAction({
    description: "Archive an account (hidden from lists and quick add, kept in history) or bring it back.",
    kind: "write",
    input: archiveInput,
    handler: ({ id, archived }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.update(a).set({ archived }).where(eq(a.id, id))
      }),
  }),

  deleteAccount: defineAction({
    description: "Permanently delete an account that has no transactions (its recurring templates go with it). Archive accounts with history instead.",
    kind: "write",
    input: idInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        try {
          await tx.delete(a).where(eq(a.id, id))
        } catch (e) {
          const code = (e as { cause?: { code?: string } })?.cause?.code ?? (e as { code?: string }).code
          if (code === "23503") throw new BudgetInputError("This account has transactions. Archive it instead.")
          throw e
        }
      }),
  }),

  // Categories --------------------------------------------------------------

  listCategories: defineAction({
    description:
      "List income and expense categories with their parent (one level of subcategories), colour token and how many transactions use each.",
    kind: "read",
    input: z.object({ includeArchived: z.boolean().default(false) }),
    handler: ({ includeArchived }): Promise<Category[]> => asViewer((tx) => loadCategories(tx, includeArchived)),
  }),

  createCategory: defineAction({
    description: "Add an income or expense category, optionally under a top-level parent of the same kind.",
    kind: "write",
    input: createCategoryInput,
    handler: (input): Promise<{ id: string }> =>
      asViewer(async (tx) => {
        await checkParent(tx, input.parentId, input.kind)
        try {
          const [row] = await tx.insert(c).values(input).returning({ id: c.id })
          return { id: row!.id }
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  updateCategory: defineAction({
    description: "Rename a category or change its kind, parent or colour.",
    kind: "write",
    input: updateCategoryInput,
    handler: ({ id, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        await checkParent(tx, fields.parentId, fields.kind, id)
        try {
          await tx.update(c).set(fields).where(eq(c.id, id))
          // A limit belongs to a top-level expense category; a moved or re-kinded one loses it.
          if (fields.parentId || fields.kind !== "expense") await tx.delete(l).where(eq(l.categoryId, id))
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  archiveCategory: defineAction({
    description: "Archive a category (hidden from pickers, kept on old transactions) or bring it back.",
    kind: "write",
    input: archiveInput,
    handler: ({ id, archived }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.update(c).set({ archived }).where(eq(c.id, id))
      }),
  }),

  deleteCategory: defineAction({
    description: "Permanently delete a category. Its transactions become uncategorised; its subcategories become top-level.",
    kind: "write",
    input: idInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.delete(c).where(eq(c.id, id))
      }),
  }),

  // Limits ------------------------------------------------------------------

  limits: defineAction({
    description:
      "Monthly spending limits per top-level expense category (default: the current month in the user's timezone), in the base currency: each limit with what the month has spent so far (subcategories included, transfers left out), what's left (negative once over), percent used, status (ok under 90 %, near from 90 %, over at 100 %), the month-end total at the current pace, and the category's average over the previous three months. Also lists top-level expense categories without a limit, with their averages (a starting point for setting one).",
    kind: "read",
    input: monthInput,
    handler: async ({ month }): Promise<LimitsData> => {
      const today = await viewerToday()
      return loadLimits(month ?? monthOf(today), today)
    },
  }),

  setLimit: defineAction({
    description:
      "Set or change the monthly spending limit of a top-level expense category, in the base currency (minor units, e.g. 600000 = 6 000 CZK). It applies to every month and counts the category's subcategories. The user gets a Telegram message at 90 % and at 100 %.",
    kind: "write",
    input: setLimitInput,
    handler: ({ categoryId, amountMinor }): Promise<void> =>
      asViewer(async (tx) => {
        const [cat] = await tx.select({ kind: c.kind, parentId: c.parentId }).from(c).where(eq(c.id, categoryId))
        if (!cat) throw new BudgetInputError("That category doesn't exist any more.")
        if (cat.kind !== "expense") throw new BudgetInputError("Limits are for expense categories.")
        if (cat.parentId) throw new BudgetInputError("Set the limit on the parent category: it counts its subcategories.")
        await tx
          .insert(l)
          .values({ categoryId, amountMinor })
          .onConflictDoUpdate({ target: [l.ownerId, l.categoryId], set: { amountMinor } })
      }),
  }),

  removeLimit: defineAction({
    description: "Remove the monthly limit of an expense category. Its spending is still tracked; only the limit and its alerts go.",
    kind: "write",
    input: removeLimitInput,
    handler: ({ categoryId }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.delete(l).where(eq(l.categoryId, categoryId))
      }),
  }),

  // Recurring ---------------------------------------------------------------

  listRecurring: defineAction({
    description:
      "List recurring templates (rent, salary, subscriptions): signed amount, account, category, rule (every N weeks/months/years from startOn), next due date and whether active.",
    kind: "read",
    input: z.object({}),
    handler: (): Promise<Recurring[]> => asViewer((tx) => loadRecurring(tx)),
  }),

  subscriptions: defineAction({
    description:
      "Every recurring expense (money out) for the Subscriptions screen: each with its next charge on or after today (null when paused or finished), what it costs a month and a year (positive minor units), and whether it is marked as a subscription. Totals per currency for active subscriptions and for all active recurring expenses.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<SubscriptionsData> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const [rows, base] = await Promise.all([loadRecurring(tx, lt(r.amountMinor, 0)), baseCurrency(tx)])
        const items: SubscriptionItem[] = rows.map((row) => ({
          ...row,
          nextCharge: nextCharge(row, today),
          monthlyMinor: monthlyCost(row.amountMinor, row),
          yearlyMinor: yearlyCost(row.amountMinor, row),
        }))
        // Active first, soonest charge first; paused and finished ones by name.
        items.sort((x, y) => {
          if (!!x.nextCharge !== !!y.nextCharge) return x.nextCharge ? -1 : 1
          if (x.nextCharge && y.nextCharge && x.nextCharge !== y.nextCharge) return x.nextCharge < y.nextCharge ? -1 : 1
          return x.note.localeCompare(y.note)
        })
        const charging = items.filter((i) => i.nextCharge)
        return {
          today,
          baseCurrency: base,
          items,
          subscriptions: totalsByCurrency(charging.filter((i) => i.subscription), base),
          allRecurring: totalsByCurrency(charging, base),
        }
      })
    },
  }),

  upcomingPayments: defineAction({
    description:
      "Recurring expenses expected between two dates, soonest first: by default the next 7 days from today (in the user's timezone); `from`/`to` (inclusive) or `days` pick another range. Paused templates and charges already recorded are left out. amountMinor is positive (money out).",
    kind: "read",
    input: upcomingPaymentsInput,
    handler: async ({ from, to, days, subscriptionsOnly }): Promise<UpcomingPayment[]> => {
      const start = from ?? (await viewerToday())
      const end = to ?? dayRange(start, days).to
      return asViewer(async (tx) => {
        const rows = await loadRecurring(
          tx,
          and(lt(r.amountMinor, 0), eq(r.active, true), lte(r.nextDue, end), subscriptionsOnly ? eq(r.subscription, true) : undefined),
        )
        const payments = rows.flatMap((row) =>
          chargesBetween(row, start, end).map((date) => ({
            recurringId: row.id,
            note: row.note,
            amountMinor: Math.abs(row.amountMinor),
            currency: row.currency,
            date,
            subscription: row.subscription,
            categoryName: row.categoryName,
            accountName: row.accountName,
          })),
        )
        return payments.sort((x, y) => (x.date === y.date ? x.note.localeCompare(y.note) : x.date < y.date ? -1 : 1))
      })
    },
  }),

  setRecurringSubscription: defineAction({
    description: "Mark a recurring expense as a subscription (listed and totalled under Subscriptions) or not.",
    kind: "write",
    input: setSubscriptionInput,
    handler: ({ id, subscription }): Promise<void> =>
      asViewer(async (tx) => {
        const [row] = await tx.update(r).set({ subscription }).where(and(eq(r.id, id), subscription ? lt(r.amountMinor, 0) : undefined)).returning({ id: r.id })
        if (!row) throw new BudgetInputError(subscription ? "Only a recurring expense can be a subscription." : "That template doesn't exist any more.")
      }),
  }),

  dueCount: defineAction({
    description: "How many active recurring templates have an occurrence due today or earlier.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<number> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const [row] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(r)
          .where(and(eq(r.active, true), lte(r.nextDue, today)))
        return row?.n ?? 0
      })
    },
  }),

  createRecurring: defineAction({
    description:
      "Add a recurring template. freq is weekly, monthly or yearly, every `interval` periods from startOn (a 31st falls on the last day of shorter months). Occurrences become transactions when generateDue runs; a start in the past back-fills.",
    kind: "write",
    input: createRecurringInput,
    handler: (input): Promise<{ id: string }> =>
      asViewer(async (tx) => {
        try {
          const [row] = await tx
            .insert(r)
            .values({ ...input, subscription: input.subscription && input.amountMinor < 0, nextDue: input.startOn })
            .returning({ id: r.id })
          return { id: row!.id }
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  updateRecurring: defineAction({
    description:
      "Change a recurring template. Already generated transactions stay as they are; if the start date changes, the next due date restarts from it (dates already generated are skipped).",
    kind: "write",
    input: updateRecurringInput,
    handler: ({ id, subscription, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        const [current] = await tx
          .select({ startOn: r.startOn, nextDue: r.nextDue, subscription: r.subscription })
          .from(r)
          .where(eq(r.id, id))
        if (!current) throw new BudgetInputError("That template doesn't exist any more.")
        const nextDue = current.startOn === fields.startOn ? current.nextDue : fields.startOn
        // Income is never a subscription; left out, the flag stays as it was.
        const flag = (subscription ?? current.subscription) && fields.amountMinor < 0
        try {
          await tx.update(r).set({ ...fields, subscription: flag, nextDue }).where(eq(r.id, id))
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  setRecurringActive: defineAction({
    description: "Pause or resume a recurring template.",
    kind: "write",
    input: setActiveInput,
    handler: ({ id, active }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.update(r).set({ active }).where(eq(r.id, id))
      }),
  }),

  deleteRecurring: defineAction({
    description: "Delete a recurring template. Transactions it already created are kept.",
    kind: "write",
    input: idInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.delete(r).where(eq(r.id, id))
      }),
  }),

  generateDue: defineAction({
    description:
      "Create the transactions every active recurring template owes up to today (in the user's timezone) and move each template's next due date forward. Idempotent: running it twice creates nothing the second time. Returns how many transactions were created.",
    kind: "write",
    input: z.object({}),
    handler: async (): Promise<{ created: number; templates: number }> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        // Row locks: two concurrent runs can't both generate the same template.
        const due = await tx
          .select()
          .from(r)
          .where(and(eq(r.active, true), lte(r.nextDue, today)))
          .for("update")
        let created = 0
        for (const tpl of due) {
          const { dates, nextDue } = dueDates(tpl, tpl.nextDue, today)
          if (dates.length) {
            const inserted = await tx
              .insert(t)
              .values(
                dates.map((occurredOn) => ({
                  accountId: tpl.accountId,
                  categoryId: tpl.categoryId,
                  amountMinor: tpl.amountMinor,
                  occurredOn,
                  note: tpl.note,
                  tags: tpl.tags,
                  recurringId: tpl.id,
                })),
              )
              .onConflictDoNothing({ target: [t.recurringId, t.occurredOn] })
              .returning({ id: t.id })
            created += inserted.length
          }
          await tx
            .update(r)
            .set(nextDue ? { nextDue } : { active: false, nextDue: dates.at(-1) ?? tpl.nextDue })
            .where(eq(r.id, tpl.id))
        }
        return { created, templates: due.length }
      })
    },
  }),

  // Goals -------------------------------------------------------------------

  listGoals: defineAction({
    description:
      "List savings goals with target, deadline and progress: the linked account's current balance, or the manually saved amount when no account is linked.",
    kind: "read",
    input: z.object({}),
    handler: (): Promise<Goal[]> =>
      asViewer(async (tx) => {
        const [goals, accounts] = await Promise.all([
          tx.select().from(g).where(eq(g.archived, false)).orderBy(asc(g.deadline), asc(g.name)),
          loadAccounts(tx, true),
        ])
        return goals.map((goal) => {
          const account = goal.accountId ? accounts.find((x) => x.id === goal.accountId) : undefined
          return {
            id: goal.id,
            name: goal.name,
            targetMinor: goal.targetMinor,
            currency: account?.currency ?? goal.currency,
            deadline: goal.deadline,
            accountId: goal.accountId,
            accountName: account?.name ?? null,
            savedMinor: goal.savedMinor,
            progressMinor: account ? Math.max(0, account.balanceMinor) : goal.savedMinor,
          }
        })
      }),
  }),

  createGoal: defineAction({
    description:
      "Add a savings goal: name, target amount (minor units), optional deadline, and either a linked account (progress follows its balance) or a manually saved amount.",
    kind: "write",
    input: createGoalInput,
    handler: (input): Promise<{ id: string }> =>
      asViewer(async (tx) => {
        try {
          const [row] = await tx.insert(g).values(input).returning({ id: g.id })
          return { id: row!.id }
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  updateGoal: defineAction({
    description: "Change a savings goal's name, target, deadline, linked account or saved amount.",
    kind: "write",
    input: updateGoalInput,
    handler: ({ id, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        try {
          await tx.update(g).set(fields).where(eq(g.id, id))
        } catch (e) {
          friendly(e)
        }
      }),
  }),

  deleteGoal: defineAction({
    description: "Permanently delete a savings goal (the linked account is untouched).",
    kind: "write",
    input: idInput,
    handler: ({ id }): Promise<void> =>
      asViewer(async (tx) => {
        await tx.delete(g).where(eq(g.id, id))
      }),
  }),

  // Plan --------------------------------------------------------------------

  getPlan: defineAction({
    description:
      "The capital-growth plan (starting capital, monthly contribution, expected annual return in basis points, horizon in years, start month) compared month by month with actual net worth: the sum of balances of accounts in the plan's currency at each month's end. Null plan when none is saved.",
    kind: "read",
    input: z.object({}),
    handler: async (): Promise<{ plan: PlanRow | null; rows: ComparisonRow[]; currentMonth: string }> => {
      const currentMonth = monthOf(await viewerToday())
      return asViewer(async (tx) => {
        const [plan] = await tx
          .select({
            startingCapitalMinor: p.startingCapitalMinor,
            monthlyContributionMinor: p.monthlyContributionMinor,
            annualReturnBp: p.annualReturnBp,
            horizonYears: p.horizonYears,
            startOn: p.startOn,
            currency: p.currency,
          })
          .from(p)
          .limit(1)
        if (!plan) return { plan: null, rows: [], currentMonth }
        const months = actualMonths(plan, currentMonth)
        const [accounts, sums] = await Promise.all([
          tx
            .select({ openingBalanceMinor: a.openingBalanceMinor, openedOn: a.openedOn })
            .from(a)
            .where(eq(a.currency, plan.currency)),
          tx
            .select({
              month: sql<string>`to_char(${t.occurredOn}, 'YYYY-MM')`,
              sum: sql<string>`sum(${t.amountMinor})`,
            })
            .from(t)
            .where(eq(t.currency, plan.currency))
            .groupBy(sql`1`),
        ])
        const actual = netWorthByMonth(accounts, new Map(sums.map((x) => [x.month, Number(x.sum)])), months)
        return { plan, rows: comparePlan(projectPlan(plan), actual, currentMonth), currentMonth }
      })
    },
  }),

  savePlan: defineAction({
    description:
      "Create or replace the capital-growth plan. annualReturnBp is basis points (700 = 7 %); startMonth is YYYY-MM.",
    kind: "write",
    input: planInput,
    handler: ({ startMonth, ...fields }): Promise<void> =>
      asViewer(async (tx) => {
        const values = { ...fields, startOn: `${startMonth}-01` }
        await tx.insert(p).values(values).onConflictDoUpdate({ target: p.ownerId, set: values })
      }),
  }),

  // Import ------------------------------------------------------------------

  existingKeys: defineAction({
    description:
      "Duplicate-detection keys (date|amount|normalised note) of an account's transactions between two dates, for previewing an import.",
    kind: "read",
    input: existingKeysInput,
    handler: ({ accountId, from, to }): Promise<string[]> =>
      asViewer(async (tx) => {
        const rows = await tx
          .select({ occurredOn: t.occurredOn, amountMinor: t.amountMinor, note: t.note })
          .from(t)
          .where(and(eq(t.accountId, accountId), gte(t.occurredOn, from), lte(t.occurredOn, to)))
        return rows.map(dedupeKey)
      }),
  }),

  importTransactions: defineAction({
    description:
      "Import transactions into one account. Rows already present (same date, signed amount and note, ignoring case and spacing) are skipped, counting repeats; a row with an importKey (its stable id in the source) is skipped instead when that key was imported before, so re-running an import never duplicates. categoryName is matched to an existing category by name (case-insensitive, the kind that fits the sign first); unknown names stay uncategorised. Returns the new ids (for undo) and how many were skipped.",
    kind: "write",
    input: importInput,
    handler: ({ accountId, rows }): Promise<{ ids: string[]; skipped: number }> =>
      asViewer(async (tx) => {
        const [account] = await tx.select({ id: a.id }).from(a).where(eq(a.id, accountId))
        if (!account) throw new BudgetInputError("Choose an account to import into.")

        // Keyed rows: new unless the key exists (anywhere in the budget) or repeats in this batch.
        const keys = [...new Set(rows.flatMap((x) => (x.importKey ? [x.importKey] : [])))]
        const knownKeys = new Set<string>()
        for (let i = 0; i < keys.length; i += 500) {
          const found = await tx
            .select({ key: t.importKey })
            .from(t)
            .where(inArray(t.importKey, keys.slice(i, i + 500)))
          for (const row of found) knownKeys.add(row.key!)
        }
        const keyed: typeof rows = []
        for (const row of rows) {
          if (!row.importKey || knownKeys.has(row.importKey)) continue
          knownKeys.add(row.importKey)
          keyed.push(row)
        }

        // Unkeyed rows: new unless the same date, amount and note is already there.
        const plain = rows.filter((x) => !x.importKey)
        let freshPlain: typeof plain = []
        if (plain.length) {
          const dates = plain.map((x) => x.occurredOn).sort()
          const existing = await tx
            .select({ occurredOn: t.occurredOn, amountMinor: t.amountMinor, note: t.note })
            .from(t)
            .where(and(eq(t.accountId, accountId), gte(t.occurredOn, dates[0]!), lte(t.occurredOn, dates.at(-1)!)))
          const duplicate = markDuplicates(plain, existing.map(dedupeKey))
          freshPlain = plain.filter((_, i) => !duplicate[i])
        }

        const fresh = [...keyed, ...freshPlain]
        if (fresh.length === 0) return { ids: [], skipped: rows.length }

        const categories = await tx.select({ id: c.id, name: c.name, kind: c.kind }).from(c)
        const categoryFor = (name: string | null, amountMinor: number) => {
          if (!name) return null
          const wanted = name.trim().toLowerCase()
          const kind = amountMinor < 0 ? "expense" : "income"
          const named = categories.filter((x) => x.name.toLowerCase() === wanted)
          return (named.find((x) => x.kind === kind) ?? named[0])?.id ?? null
        }
        const ids: string[] = []
        for (let i = 0; i < fresh.length; i += 500) {
          const inserted = await tx
            .insert(t)
            .values(
              fresh.slice(i, i + 500).map((row) => ({
                accountId,
                categoryId: categoryFor(row.categoryName, row.amountMinor),
                amountMinor: row.amountMinor,
                occurredOn: row.occurredOn,
                note: row.note.trim(),
                importKey: row.importKey ?? null,
                ...(row.recordedAt ? { createdAt: new Date(row.recordedAt) } : {}),
              })),
            )
            // A concurrent import of the same keys: the other one wins, nothing doubles.
            .onConflictDoNothing({ target: [t.ownerId, t.importKey] })
            .returning({ id: t.id })
          ids.push(...inserted.map((x) => x.id))
        }
        return { ids, skipped: rows.length - ids.length }
      }),
  }),
}
