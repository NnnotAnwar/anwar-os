// How Budget counts a period's money in and out, everywhere it sums it up: the
// overview (and the monthly report built on it), limits and the money flow.
// Pure: safe on the server, in the browser and in tests.
//
// - Transfers between own accounts are left out (callers filter them).
// - A category's amounts net out over the period: a refund (money in, in a
//   spending category) lowers what that category spent; a correction (money
//   out, in an income category) lowers what it brought in.
// - What a category nets to counts on the side of its sign: a spending
//   category that got more back than it spent in the period (bought last
//   month, returned this one) adds the difference to money in.
// - Uncategorised amounts don't net: each counts by its own sign.

/** The key a transaction nets under: its category (top-level, where subcategories roll up), or for uncategorised ones its sign. */
export function netKey(categoryId: string | null, amountMinor: number): string {
  return categoryId ?? (amountMinor > 0 ? "none:in" : "none:out")
}

/** Signed per-key sums split into money in and money out (both as positive amounts). */
export function splitNets<T extends { amountMinor: number }>(nets: Iterable<T>): { income: T[]; spending: T[]; incomeMinor: number; expenseMinor: number } {
  const income: T[] = []
  const spending: T[] = []
  let incomeMinor = 0
  let expenseMinor = 0
  for (const net of nets) {
    if (net.amountMinor > 0) {
      income.push(net)
      incomeMinor += net.amountMinor
    } else if (net.amountMinor < 0) {
      spending.push({ ...net, amountMinor: -net.amountMinor })
      expenseMinor -= net.amountMinor
    }
  }
  return { income, spending, incomeMinor, expenseMinor }
}

/** Money in and out, both as positive amounts. */
export type InOut = { incomeMinor: number; expenseMinor: number }

/**
 * Money in and out per group (a currency, say), with each category netted
 * within its group first: the rule above, for sums kept apart by currency.
 */
export function netByGroup(rows: Iterable<{ group: string; categoryId: string | null; amountMinor: number }>): Map<string, InOut> {
  const nets = new Map<string, { group: string; amountMinor: number }>()
  for (const row of rows) {
    if (!row.amountMinor) continue
    const key = `${row.group}\u0000${netKey(row.categoryId, row.amountMinor)}`
    const net = nets.get(key)
    if (net) net.amountMinor += row.amountMinor
    else nets.set(key, { group: row.group, amountMinor: row.amountMinor })
  }
  const totals = new Map<string, InOut>()
  for (const { group, amountMinor } of nets.values()) {
    if (!amountMinor) continue
    const sum = totals.get(group) ?? { incomeMinor: 0, expenseMinor: 0 }
    if (amountMinor > 0) sum.incomeMinor += amountMinor
    else sum.expenseMinor -= amountMinor
    totals.set(group, sum)
  }
  return totals
}
