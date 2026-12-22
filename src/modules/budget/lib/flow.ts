// Money flow: a period's transactions as a Sankey diagram's nodes and links.
// Pure: safe on the server, in the browser and in tests.
//
//   income categories ─┐                ┌─ expense categories ─ subcategories
//   (Salary, Tips, …)  ├─▶ the period ─▶┤
//   From savings ──────┘                └─ Saved
//
// The rules, as on the overview:
// - Transfers between own accounts are left out (they are neither income nor
//   spending).
// - A category's amounts net out, and the net's sign decides its side
//   (lib/net.ts): a refund lowers its category's spending; one that got more
//   back than it spent is money in. Uncategorised amounts count by their sign.
// - Income rolls subcategories up into their top-level category; spending
//   does too, and optionally splits again into subcategories in a fourth
//   column.
// - Amounts in other currencies convert into the base at the ČNB rate of their
//   own day (fx/convert.ts), each one on its own; what has no rate stays out of
//   the flows and is listed in `unconverted`.
// - The two sides balance through one node: what's left over goes to "Saved",
//   what spending took beyond income comes "From savings".
// - Flows under `minShare` of their side's total (income, spending, or the
//   category for subcategories) are grouped into "Other" when there are at
//   least two of them, and a column never holds more than `maxPerColumn`
//   nodes, so the chart stays readable.
// Every link's value is a whole number of minor units, and each node's links
// in and out add up to its value exactly.

import { FxTally, type FxNote, type RateBook } from "../fx/convert"
import { netByGroup, netKey } from "./net"

export type FlowCategory = { id: string; name: string; color: string | null }

/** One transaction, or several in the base currency already summed (same category, same sign). */
export type FlowRow = {
  amountMinor: number
  currency: string
  /** The transaction's day, for its exchange rate. */
  day: string
  /** Part of a transfer between own accounts. */
  transfer: boolean
  /** The transaction's own category (null: uncategorised). */
  category: FlowCategory | null
  /** The category's parent when it is a subcategory. */
  parent: FlowCategory | null
}

export type FlowNodeKind = "income" | "period" | "expense" | "detail" | "saved" | "fromSavings" | "other"

export type FlowNode = {
  id: string
  label: string
  /** 0 money in · 1 the period · 2 money out · 3 subcategories. */
  column: 0 | 1 | 2 | 3
  kind: FlowNodeKind
  /** A category colour token (lib/colors.ts); null: neutral. */
  color: string | null
  valueMinor: number
  /** The category behind the node, for links to its transactions; null for synthetic nodes. */
  categoryId: string | null
  /** A grouped "Other": what it holds, largest first. */
  members?: { label: string; valueMinor: number }[]
}

export type FlowLink = { source: string; target: string; valueMinor: number }

export type FlowCurrencyLeftOut = { currency: string; incomeMinor: number; expenseMinor: number }

export type MoneyFlow = {
  baseCurrency: string
  incomeMinor: number
  expenseMinor: number
  /** income − spending: above zero went to "Saved", below zero came "From savings". */
  netMinor: number
  /** Ordered by column, then top to bottom. Empty when nothing moved. */
  nodes: FlowNode[]
  links: FlowLink[]
  fx: FxNote
  /** Amounts in currencies without a rate: not in the flows. */
  unconverted: FlowCurrencyLeftOut[]
}

export type FlowOptions = {
  base: string
  /** Rates for the foreign rows (fx/rates.ts rateBookFor); unused when everything is in the base. */
  book: RateBook
  /** The hub's label ("November 2026", "2026"). */
  periodLabel: string
  /** Split spending into subcategories (a fourth column). Default true. */
  details?: boolean
  /** Below this share of its side's total a flow joins "Other". Default 0.025. */
  minShare?: number
  /** At most this many nodes in a column (Other and the balance node included). Default 10. */
  maxPerColumn?: number
}

export const UNCATEGORISED = "Uncategorised"
export const OTHER = "Other"
export const SAVED = "Saved"
export const FROM_SAVINGS = "From savings"
/** Spending on a category itself, next to its subcategories. */
export const GENERAL = "General"

type Bucket = { key: string; label: string; color: string | null; categoryId: string | null; valueMinor: number }
type ExpenseBucket = Bucket & { details: Map<string, Bucket>; hasSubcategories: boolean }

const NONE = "none"

function add<T extends Bucket>(map: Map<string, T>, key: string, make: () => T, minor: number): T {
  let bucket = map.get(key)
  if (!bucket) {
    bucket = make()
    map.set(key, bucket)
  }
  bucket.valueMinor += minor
  return bucket
}

const largestFirst = (a: Bucket, b: Bucket) => b.valueMinor - a.valueMinor || a.label.localeCompare(b.label)

/**
 * Splits `items` into the ones shown on their own and the ones grouped into
 * "Other". Only groups two or more (one small flow stays itself); a real
 * category called "Other" joins the group rather than standing next to it.
 */
export function groupSmall<T extends Bucket>(items: T[], threshold: number, max: number): { kept: T[]; grouped: T[] } {
  const sorted = [...items].sort(largestFirst)
  const big = sorted.filter((b) => b.valueMinor >= threshold)
  let kept = big.slice(0, Math.max(1, max))
  let grouped = sorted.filter((b) => !kept.includes(b))
  if (grouped.length === 1 && sorted.length <= max) {
    // One small flow alone isn't worth an "Other": it keeps its name.
    kept = sorted
    grouped = []
  } else if (grouped.length > 0 && kept.length >= max) {
    // Make room for the "Other" node itself.
    grouped = [kept[kept.length - 1]!, ...grouped]
    kept = kept.slice(0, -1)
  }
  if (grouped.length > 0) {
    const namedOther = kept.find((b) => b.label.trim().toLowerCase() === OTHER.toLowerCase())
    if (namedOther) {
      kept = kept.filter((b) => b !== namedOther)
      grouped = [namedOther, ...grouped].sort(largestFirst)
    }
  }
  return { kept, grouped }
}

function otherNode(id: string, column: FlowNode["column"], grouped: Bucket[]): FlowNode {
  return {
    id,
    label: OTHER,
    column,
    kind: "other",
    color: null,
    valueMinor: grouped.reduce((sum, b) => sum + b.valueMinor, 0),
    categoryId: null,
    members: grouped.map((b) => ({ label: b.label, valueMinor: b.valueMinor })),
  }
}

export function moneyFlow(rows: FlowRow[], options: FlowOptions): MoneyFlow {
  const { base, book, periodLabel, details = true, minShare = 0.025, maxPerColumn = 10 } = options
  const fx = new FxTally(book, base)
  // Signed nets per category and subcategory first (lib/net.ts), then each on its side.
  const nets = new Map<string, ExpenseBucket>()
  // What can't be converted stays apart, netted the same way within its currency.
  const leftOutRows: { group: string; categoryId: string | null; amountMinor: number }[] = []

  for (const row of rows) {
    if (row.transfer || row.amountMinor === 0) continue
    const minor = fx.convert(row.amountMinor, row.currency, row.day)
    if (minor === null) {
      leftOutRows.push({ group: row.currency, categoryId: (row.parent ?? row.category)?.id ?? null, amountMinor: row.amountMinor })
      continue
    }
    if (minor === 0) continue
    const top = row.parent ?? row.category
    const key = top?.id ?? NONE
    const make = () => ({ key, label: top?.name ?? UNCATEGORISED, color: top?.color ?? null, categoryId: top?.id ?? null, valueMinor: 0 })
    const bucket = add(nets, netKey(top?.id ?? null, minor), () => ({ ...make(), details: new Map<string, Bucket>(), hasSubcategories: false }), minor)
    if (row.parent && row.category) {
      const sub = row.category
      bucket.hasSubcategories = true
      add(bucket.details, sub.id, () => ({ key: sub.id, label: sub.name, color: sub.color ?? top?.color ?? null, categoryId: sub.id, valueMinor: 0 }), minor)
    } else {
      add(bucket.details, NONE, () => ({ key: NONE, label: GENERAL, color: top?.color ?? null, categoryId: top?.id ?? null, valueMinor: 0 }), minor)
    }
  }

  const income = new Map<string, Bucket>()
  const expense = new Map<string, ExpenseBucket>()
  for (const b of nets.values()) {
    if (b.valueMinor > 0) {
      income.set(b.key, { key: b.key, label: b.label, color: b.color, categoryId: b.categoryId, valueMinor: b.valueMinor })
    } else if (b.valueMinor < 0) {
      // Split into subcategories only when each of them nets to spending: a
      // subcategory that got more back than it spent has no flow of its own.
      const details = new Map<string, Bucket>()
      let split = b.hasSubcategories
      for (const d of b.details.values()) {
        if (d.valueMinor > 0) split = false
        else if (d.valueMinor < 0) details.set(d.key, { ...d, valueMinor: -d.valueMinor })
      }
      expense.set(b.key, { ...b, valueMinor: -b.valueMinor, details, hasSubcategories: split })
    }
  }

  const incomeMinor = [...income.values()].reduce((s, b) => s + b.valueMinor, 0)
  const expenseMinor = [...expense.values()].reduce((s, b) => s + b.valueMinor, 0)
  const netMinor = incomeMinor - expenseMinor
  const total = Math.max(incomeMinor, expenseMinor)
  const result: MoneyFlow = {
    baseCurrency: base,
    incomeMinor,
    expenseMinor,
    netMinor,
    nodes: [],
    links: [],
    fx: fx.note(),
    unconverted: [...netByGroup(leftOutRows)].map(([currency, sums]) => ({ currency, ...sums })).sort((a, b) => a.currency.localeCompare(b.currency)),
  }
  if (total === 0) return result

  const nodes: FlowNode[] = []
  const links: FlowLink[] = []
  const PERIOD = "period"

  // Money in, and what came from savings when spending was larger.
  const fromSavings = netMinor < 0 ? -netMinor : 0
  const inSide = groupSmall([...income.values()], incomeMinor * minShare, maxPerColumn - (fromSavings ? 1 : 0))
  for (const b of inSide.kept) {
    nodes.push({ id: `in:${b.key}`, label: b.label, column: 0, kind: "income", color: b.color, valueMinor: b.valueMinor, categoryId: b.categoryId })
  }
  if (inSide.grouped.length) nodes.push(otherNode("in:other", 0, inSide.grouped))
  if (fromSavings) nodes.push({ id: "from-savings", label: FROM_SAVINGS, column: 0, kind: "fromSavings", color: null, valueMinor: fromSavings, categoryId: null })
  for (const n of nodes) links.push({ source: n.id, target: PERIOD, valueMinor: n.valueMinor })

  nodes.push({ id: PERIOD, label: periodLabel, column: 1, kind: "period", color: null, valueMinor: total, categoryId: null })

  // Money out, and what was left over.
  const saved = netMinor > 0 ? netMinor : 0
  const outSide = groupSmall([...expense.values()], expenseMinor * minShare, maxPerColumn - (saved ? 1 : 0))
  const outNodes: FlowNode[] = outSide.kept.map((b) => ({
    id: `out:${b.key}`,
    label: b.label,
    column: 2,
    kind: "expense",
    color: b.color,
    valueMinor: b.valueMinor,
    categoryId: b.categoryId,
  }))
  if (outSide.grouped.length) outNodes.push(otherNode("out:other", 2, outSide.grouped))
  if (saved) outNodes.push({ id: "saved", label: SAVED, column: 2, kind: "saved", color: null, valueMinor: saved, categoryId: null })
  for (const n of outNodes) {
    nodes.push(n)
    links.push({ source: PERIOD, target: n.id, valueMinor: n.valueMinor })
  }

  // Subcategories, for the categories that have any.
  if (details) {
    const detailNodes: FlowNode[] = []
    for (const b of outSide.kept) {
      if (!b.hasSubcategories) continue
      const parentId = `out:${b.key}`
      const split = groupSmall([...b.details.values()], b.valueMinor * minShare, maxPerColumn)
      const children: FlowNode[] = split.kept.map((d) => ({
        id: `sub:${b.key}:${d.key}`,
        label: d.label,
        column: 3,
        kind: "detail",
        color: d.color,
        valueMinor: d.valueMinor,
        categoryId: d.categoryId,
      }))
      if (split.grouped.length) children.push({ ...otherNode(`sub:${b.key}:other`, 3, split.grouped), color: b.color })
      for (const child of children) {
        detailNodes.push(child)
        links.push({ source: parentId, target: child.id, valueMinor: child.valueMinor })
      }
    }
    nodes.push(...detailNodes)
  }

  result.nodes = nodes
  result.links = links
  return result
}

/** A node's share of the period's total, in whole percent ("<1" below one). */
export function sharePercent(valueMinor: number, totalMinor: number): string {
  if (totalMinor <= 0) return "0"
  const pct = (valueMinor / totalMinor) * 100
  if (pct > 0 && pct < 1) return "<1"
  return String(Math.round(pct))
}
