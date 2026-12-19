import "server-only"
import { eq } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { InternalApiError } from "@/core/internal-api"
import { budgetAccounts as a, budgetTransactions as t } from "@/db/schema"
import { actions } from "../actions"
import { todayIn } from "../lib/dates"
import { defaultAccountId } from "../lib/quick-add"
import type { Account } from "../schema"
import { findAccount } from "./lib"
import { budget, currencyCode } from "./service"

// "/transfer 2000 savings" from the expense bot: money between the owner's own
// Budget accounts, through Budget's own transfer action (two linked legs that
// reports leave out of income and spending). From the default account unless
// the text names both ("2000 cash → savings"); the bot matches nothing itself,
// it sends the words and gets back either the transfer or the accounts to
// pick from. Undo deletes both legs.

export type TransferAccount = { id: string; name: string; currency: string; balanceMinor: number }

export type BotTransfer = {
  /** The transfer id both legs share. */
  id: string
  amountMinor: number
  currency: string
  occurredOn: string
  recordedAt: string
  note: string
  from: TransferAccount
  to: TransferAccount
}

export type TransferResult =
  | { status: "created"; transfer: BotTransfer }
  | {
      status: "needs_account"
      draft: {
        amountMinor: number
        currency: string
        from: TransferAccount
        /** Open accounts in the same currency to move it to. */
        accounts: TransferAccount[]
        /** The words that named no account, when there were some. */
        unmatched: string | null
      }
    }

const name = z.string().trim().min(1).max(80)

export const transferInput = z.object({
  amountMinor: z.number().int().positive("The amount must be above zero.").max(1e13, "That amount is too large."),
  /** The currency the amount was typed in; it must be the accounts' own. */
  currency: currencyCode.optional(),
  fromAccountId: z.uuid().optional(),
  toAccountId: z.uuid().optional(),
  /** Words naming the accounts ("cash", "savings"); ids win when both are given. */
  from: name.optional(),
  to: name.optional(),
  note: z.string().trim().max(500).default(""),
})

const asTransferAccount = (x: Account): TransferAccount => ({ id: x.id, name: x.name, currency: x.currency, balanceMinor: x.balanceMinor })

function resolve(accounts: Account[], id: string | undefined, text: string | undefined): Account | null | undefined {
  if (id) {
    const found = accounts.find((x) => x.id === id)
    if (!found) throw new InternalApiError(422, "no_account", "That account doesn't exist any more.")
    return found
  }
  if (text) return findAccount(accounts, text)
  return undefined
}

/** Moves the money, or says which account to pick when the text named none (or none that matches). */
export async function transfer(input: z.infer<typeof transferInput>, timezone: string): Promise<TransferResult> {
  await actions.ensureSetup.handler({})
  const accounts = await actions.listAccounts.handler({ includeArchived: false })
  let from = resolve(accounts, input.fromAccountId, input.from)
  if (from === null) throw new InternalApiError(422, "no_account", `No account matches “${input.from}”.`)
  if (from === undefined) {
    const id = defaultAccountId(accounts)
    from = accounts.find((x) => x.id === id)
    if (!from) throw new InternalApiError(422, "no_account", "Add an account in Budget first.")
  }
  if (input.currency && input.currency !== from.currency) {
    throw new InternalApiError(422, "currency", `${from.name} is in ${from.currency}: send the amount in ${from.currency}.`)
  }
  const to = resolve(accounts, input.toAccountId, input.to)
  if (!to) {
    const source = from
    const candidates = accounts.filter((x) => x.id !== source.id && x.currency === source.currency)
    if (!candidates.length) throw new InternalApiError(422, "no_account", `Add a second account in ${from.currency} in Budget first.`)
    return {
      status: "needs_account",
      draft: {
        amountMinor: input.amountMinor,
        currency: from.currency,
        from: asTransferAccount(from),
        accounts: candidates.map(asTransferAccount),
        unmatched: to === null ? (input.to ?? null) : null,
      },
    }
  }
  if (to.id === from.id) throw new InternalApiError(422, "same_account", "Pick two different accounts.")
  const { transferId } = await budget(() =>
    actions.transfer.handler({ fromAccountId: from.id, toAccountId: to.id, amountMinor: input.amountMinor, occurredOn: todayIn(timezone), note: input.note }),
  )
  return { status: "created", transfer: await requireTransfer(transferId) }
}

const GONE = "That transfer doesn't exist any more."

/** Both legs of a transfer, as one, with the accounts' balances now. */
async function findTransfer(transferId: string): Promise<BotTransfer | null> {
  const legs = await asViewer((tx) =>
    tx
      .select({ id: t.accountId, amountMinor: t.amountMinor, currency: t.currency, occurredOn: t.occurredOn, createdAt: t.createdAt, note: t.note, name: a.name })
      .from(t)
      .innerJoin(a, eq(a.id, t.accountId))
      .where(eq(t.transferId, transferId)),
  )
  const out = legs.find((x) => x.amountMinor < 0)
  const into = legs.find((x) => x.amountMinor > 0)
  if (!out || !into) return null
  const accounts = await actions.listAccounts.handler({ includeArchived: true })
  const balance = (id: string) => accounts.find((x) => x.id === id)?.balanceMinor ?? 0
  return {
    id: transferId,
    amountMinor: into.amountMinor,
    currency: into.currency,
    occurredOn: into.occurredOn,
    recordedAt: new Date(into.createdAt).toISOString(),
    note: into.note,
    from: { id: out.id, name: out.name, currency: out.currency, balanceMinor: balance(out.id) },
    to: { id: into.id, name: into.name, currency: into.currency, balanceMinor: balance(into.id) },
  }
}

async function requireTransfer(transferId: string): Promise<BotTransfer> {
  const found = await findTransfer(transferId)
  if (!found) throw new InternalApiError(404, "gone", GONE)
  return found
}

export const undoTransferInput = z.object({ id: z.uuid("Not a transfer id.") })

/** Undo: deletes both legs; returns the transfer as it was (balances after the undo). */
export async function undoTransfer({ id }: z.infer<typeof undoTransferInput>): Promise<{ transfer: BotTransfer }> {
  const [leg] = await asViewer((tx) => tx.select({ id: t.id }).from(t).where(eq(t.transferId, id)).limit(1))
  if (!leg) throw new InternalApiError(404, "gone", GONE)
  const before = await requireTransfer(id)
  await actions.deleteTransactions.handler({ ids: [leg.id] })
  const accounts = await actions.listAccounts.handler({ includeArchived: true })
  const balance = (x: TransferAccount) => ({ ...x, balanceMinor: accounts.find((y) => y.id === x.id)?.balanceMinor ?? x.balanceMinor })
  return { transfer: { ...before, from: balance(before.from), to: balance(before.to) } }
}
