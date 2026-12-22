// Money loans in sums (unit-tested in totals.test.ts): who owes whom how much,
// per person and currency, netted ("Petr owes you 1 500 CZK"), and the sum of
// a list per currency. Only open loans with an amount count; currencies are
// never mixed or converted. Pure; client-safe.

import type { LoanDirection, LoanStatus } from "@/db/schema/loans"
import { formatMoney } from "@/modules/budget/lib/money"
import { fold } from "@/modules/budget/lib/quick-add"

export type MoneyLoan = {
  direction: LoanDirection
  status: LoanStatus
  amount: { minor: number; currency: string } | null
  personId: string | null
  name: string
}

/** One person in one currency: positive = they owe the owner, negative = the owner owes them. */
export type Balance = { personId: string | null; name: string; currency: string; netMinor: number }

const counts = (l: MoneyLoan): l is MoneyLoan & { amount: { minor: number; currency: string } } => l.status === "out" && l.amount !== null

/** Netted per person (a linked person, else the name, case and accents ignored) and currency, A–Z. */
export function balances(loans: readonly MoneyLoan[]): Balance[] {
  const map = new Map<string, Balance>()
  for (const loan of loans) {
    if (!counts(loan)) continue
    const who = loan.personId ?? `name:${fold(loan.name)}`
    const key = `${who}|${loan.amount.currency}`
    const sign = loan.direction === "lent" ? 1 : -1
    const entry = map.get(key) ?? { personId: loan.personId, name: loan.name, currency: loan.amount.currency, netMinor: 0 }
    entry.netMinor += sign * loan.amount.minor
    map.set(key, entry)
  }
  return [...map.values()].filter((b) => b.netMinor !== 0).sort((a, b) => a.name.localeCompare(b.name) || a.currency.localeCompare(b.currency))
}

/** The open amounts of a list, summed per currency (largest first). */
export function sumByCurrency(loans: readonly MoneyLoan[]): { currency: string; minor: number }[] {
  const map = new Map<string, number>()
  for (const loan of loans) if (counts(loan)) map.set(loan.amount.currency, (map.get(loan.amount.currency) ?? 0) + loan.amount.minor)
  return [...map.entries()].map(([currency, minor]) => ({ currency, minor })).sort((a, b) => b.minor - a.minor || a.currency.localeCompare(b.currency))
}

/** "Petr owes you CZK 1,500" / "You owe Anna CZK 500". */
export function balanceSentence(balance: Pick<Balance, "name" | "currency" | "netMinor">) {
  const amount = formatMoney(Math.abs(balance.netMinor), balance.currency)
  return balance.netMinor > 0 ? `${balance.name} owes you ${amount}` : `You owe ${balance.name} ${amount}`
}

/** "CZK 1,500 + EUR 20". */
export function sumLabel(sums: readonly { currency: string; minor: number }[]) {
  return sums.map((s) => formatMoney(s.minor, s.currency)).join(" + ")
}
