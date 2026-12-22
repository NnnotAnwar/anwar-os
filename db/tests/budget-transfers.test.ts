// Transfers between own accounts stay whole when one leg is edited in Budget:
// the other leg follows (opposite amount, same date and note), and the pair
// can't end up on one account or across currencies. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const { actAs, loadViewer } = await import("@/core/auth")
const { actions } = await import("@/modules/budget/actions")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-transfer-alice-${run}`

async function asAlice<T>(fn: () => Promise<T>) {
  const viewer = await loadViewer(alice)
  return actAs(viewer!, fn)
}

let main = ""
let savings = ""
let euro = ""

beforeAll(async () => {
  await admin`insert into auth."user" (id, name, email, email_verified) values (${alice}, 'Alice', ${`${alice}@test.local`}, true)`
  await asAlice(() => actions.ensureSetup.handler({}))
  const accounts = await asAlice(() => actions.listAccounts.handler({ includeArchived: false }))
  main = accounts[0]!.id
  savings = (await asAlice(() => actions.createAccount.handler({ name: "Savings", kind: "savings", currency: "CZK", openingBalanceMinor: 0 }))).id
  euro = (await asAlice(() => actions.createAccount.handler({ name: "Euro", kind: "bank", currency: "EUR", openingBalanceMinor: 0 }))).id
})

afterAll(async () => {
  await admin`delete from budget_transactions where owner_id = ${alice}`
  await admin`delete from auth."user" where id = ${alice}`
  await admin.end()
})

const legs = (transferId: string) =>
  admin<{ id: string; account_id: string; amount_minor: string; occurred_on: string; note: string }[]>`
    select id, account_id, amount_minor::text, occurred_on::text, note from budget_transactions
    where transfer_id = ${transferId} order by amount_minor`

describe("budget: editing one leg of a transfer", () => {
  it("moves the other leg along: opposite amount, same date and note", async () => {
    const { transferId } = await asAlice(() =>
      actions.transfer.handler({ fromAccountId: main, toAccountId: savings, amountMinor: 200000, occurredOn: "2026-11-10", note: "" }),
    )
    const [out] = await legs(transferId)
    await asAlice(() =>
      actions.updateTransaction.handler({ id: out!.id, accountId: main, categoryId: null, amountMinor: -250000, occurredOn: "2026-11-12", note: "Savings", tags: [] }),
    )
    const after = await legs(transferId)
    expect(after.map((l) => [l.account_id, l.amount_minor, l.occurred_on, l.note])).toEqual([
      [main, "-250000", "2026-11-12", "Savings"],
      [savings, "250000", "2026-11-12", "Savings"],
    ])
    // Balances still add up: the money only moved.
    const accounts = await asAlice(() => actions.listAccounts.handler({ includeArchived: false }))
    const balance = (id: string) => accounts.find((x) => x.id === id)!.balanceMinor
    expect(balance(main) + balance(savings)).toBe(0)
  })

  it("refuses to put both legs on one account or across currencies", async () => {
    const { transferId } = await asAlice(() =>
      actions.transfer.handler({ fromAccountId: main, toAccountId: savings, amountMinor: 1000, occurredOn: "2026-11-10", note: "" }),
    )
    const [out] = await legs(transferId)
    const edit = (accountId: string) =>
      asAlice(() => actions.updateTransaction.handler({ id: out!.id, accountId, categoryId: null, amountMinor: -1000, occurredOn: "2026-11-10", note: "", tags: [] }))
    await expect(edit(savings)).rejects.toThrow("Pick two different accounts.")
    await expect(edit(euro)).rejects.toThrow("same currency")
    expect((await legs(transferId)).map((l) => l.amount_minor)).toEqual(["-1000", "1000"])
  })

  it("leaves ordinary transactions alone", async () => {
    const { id } = await asAlice(() =>
      actions.createTransaction.handler({ accountId: main, categoryId: null, amountMinor: -500, occurredOn: "2026-11-10", note: "", tags: [] }),
    )
    await asAlice(() => actions.updateTransaction.handler({ id, accountId: euro, categoryId: null, amountMinor: -700, occurredOn: "2026-11-11", note: "x", tags: [] }))
    const [row] = await admin`select account_id, currency, amount_minor::text from budget_transactions where id = ${id}`
    expect(row).toEqual({ account_id: euro, currency: "EUR", amount_minor: "-700" })
  })
})
