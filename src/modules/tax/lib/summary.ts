// The year's money from Budget, read-only: what came in (by account, category
// and tag: salary, tips…) and the transactions tagged as candidate deductions
// (#tax-donation, #tax-pension…), totalled per tag, each one included unless
// the owner left it out. Nothing is computed into a tax. Pure; client-safe.

export type DeductionTag = { tag: string; label: string; rule: string }

/**
 * The tags that mark candidate deductions in Budget ("500 charity #tax-donation"
 * in quick add or the expense bot). Any other tag starting with "tax-" is
 * listed too, under its own name.
 */
export const deductionTags: DeductionTag[] = [
  { tag: "tax-donation", label: "Donations", rule: "donations" },
  { tag: "tax-pension", label: "Pension savings", rule: "retirement" },
  { tag: "tax-life-insurance", label: "Life insurance", rule: "retirement" },
  { tag: "tax-dip", label: "DIP", rule: "retirement" },
  { tag: "tax-care", label: "Long-term care insurance", rule: "retirement" },
  { tag: "tax-mortgage", label: "Mortgage interest", rule: "mortgage" },
]

export const TAX_TAG_PREFIX = "tax-"

/** The part of a Budget transaction this needs (budget's Transaction fits). */
export type MoneyTransaction = {
  id: string
  accountId: string
  accountName: string
  currency: string
  categoryId: string | null
  categoryName: string | null
  amountMinor: number
  occurredOn: string
  note: string
  tags: string[]
  transferId: string | null
  /** Set by budget's listTransactions for another currency than the base; null without a rate. */
  baseAmount?: { minor: number } | null
}

export type Total = { key: string; label: string; minor: number; count: number }

export type Candidate = {
  id: string
  occurredOn: string
  note: string
  categoryName: string | null
  accountName: string
  /** As recorded: negative = paid. */
  amountMinor: number
  currency: string
  /** Paid, in the base currency (positive); null when no rate could convert it. */
  paidMinor: number | null
  excluded: boolean
}

export type DeductionGroup = {
  tag: string
  label: string
  /** ./rules.ts id, or null for another tax-… tag. */
  rule: string | null
  /** The included ones, in the base currency. */
  includedMinor: number
  includedCount: number
  candidates: Candidate[]
}

export type YearMoney = {
  year: number
  currency: string
  income: { totalMinor: number; count: number; byAccount: Total[]; byCategory: Total[]; byTag: Total[] }
  deductions: DeductionGroup[]
  /** Money in that no rate could convert: not in the totals. */
  unconverted: { currency: string; minor: number }[]
  transactionCount: number
  /** Budget returned as many as it could for some month: totals may be short. */
  truncated: boolean
}

const cleanTag = (tag: string) => tag.trim().replace(/^#/, "").toLowerCase()

/** The amount in the base currency, or null. */
function inBase(t: MoneyTransaction, base: string) {
  if (t.currency === base) return t.amountMinor
  return t.baseAmount ? t.baseAmount.minor : null
}

function add(map: Map<string, Total>, key: string, label: string, minor: number) {
  const total = map.get(key) ?? { key, label, minor: 0, count: 0 }
  total.minor += minor
  total.count += 1
  map.set(key, total)
}

const sorted = (map: Map<string, Total>) => [...map.values()].sort((a, b) => b.minor - a.minor || a.label.localeCompare(b.label))

export function summarize(
  year: number,
  transactions: readonly MoneyTransaction[],
  base: string,
  excluded: ReadonlySet<string>,
  truncated = false,
): YearMoney {
  const prefix = `${year}-`
  const own = transactions.filter((t) => t.transferId === null && t.occurredOn.startsWith(prefix))
  const byAccount = new Map<string, Total>()
  const byCategory = new Map<string, Total>()
  const byTag = new Map<string, Total>()
  const unconverted = new Map<string, number>()
  let totalMinor = 0
  let count = 0

  for (const t of own) {
    if (t.amountMinor <= 0) continue
    const minor = inBase(t, base)
    if (minor === null) {
      unconverted.set(t.currency, (unconverted.get(t.currency) ?? 0) + t.amountMinor)
      continue
    }
    totalMinor += minor
    count += 1
    add(byAccount, t.accountId, t.accountName, minor)
    add(byCategory, t.categoryId ?? "none", t.categoryName ?? "Uncategorised", minor)
    for (const tag of new Set(t.tags.map(cleanTag))) if (tag) add(byTag, tag, `#${tag}`, minor)
  }

  const groups = new Map<string, DeductionGroup>()
  for (const d of deductionTags) groups.set(d.tag, { tag: d.tag, label: d.label, rule: d.rule, includedMinor: 0, includedCount: 0, candidates: [] })
  for (const t of own) {
    const tags = new Set(t.tags.map(cleanTag).filter((tag) => tag.startsWith(TAX_TAG_PREFIX) && tag.length > TAX_TAG_PREFIX.length))
    for (const tag of tags) {
      let group = groups.get(tag)
      if (!group) {
        group = { tag, label: `#${tag}`, rule: null, includedMinor: 0, includedCount: 0, candidates: [] }
        groups.set(tag, group)
      }
      const signed = inBase(t, base)
      const candidate: Candidate = {
        id: t.id,
        occurredOn: t.occurredOn,
        note: t.note,
        categoryName: t.categoryName,
        accountName: t.accountName,
        amountMinor: t.amountMinor,
        currency: t.currency,
        // Paid is money out; a refund under the same tag (money in) counts against it.
        paidMinor: signed === null ? null : -signed,
        excluded: excluded.has(t.id),
      }
      group.candidates.push(candidate)
      if (!candidate.excluded && candidate.paidMinor !== null) {
        group.includedMinor += candidate.paidMinor
        group.includedCount += 1
      }
    }
  }
  for (const g of groups.values()) g.candidates.sort((a, b) => a.occurredOn.localeCompare(b.occurredOn) || a.id.localeCompare(b.id))

  return {
    year,
    currency: base,
    income: { totalMinor, count, byAccount: sorted(byAccount), byCategory: sorted(byCategory), byTag: sorted(byTag) },
    // The known tags in their order (only with transactions), then other tax-… tags by name.
    deductions: [...groups.values()].filter((g) => g.candidates.length > 0),
    unconverted: [...unconverted].map(([currency, minor]) => ({ currency, minor })).sort((a, b) => a.currency.localeCompare(b.currency)),
    transactionCount: own.length,
    truncated,
  }
}

/** The included candidate deductions per rule, in the base currency ("retirement": pension + life insurance + …). */
export function totalsByRule(money: YearMoney): Record<string, number> {
  const out: Record<string, number> = {}
  for (const g of money.deductions) if (g.rule) out[g.rule] = (out[g.rule] ?? 0) + g.includedMinor
  return out
}
