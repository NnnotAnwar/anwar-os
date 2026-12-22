// Warranties: RLS on warranties_items / _files / _claims (with the checks that
// linked files and Budget transactions are the viewer's own), the module
// actions (create with a period or an end date, update, files, claims, the
// list views and the Budget expense picker), the osbot endpoints
// (/api/internal/osbot/warranties/*: reminder cards going out once, /warranty)
// and the expense bot's "🛡 Add warranty" (POST /api/internal/budget-bot/warranty).
// `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders as budgetSigned } from "@/lib/signed-request"
import { BUDGET_BOT_SIGNATURE_HEADERS } from "@/modules/budget/bot-api/lib"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = ["warranties", "test", randomBytes(24).toString("hex")].join("-")
const BOT_SECRET = ["warranties", "bot", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BOT_EXPENSES_API_SECRET = BOT_SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/warranties/osbot-routes")
const { warrantyPOST } = await import("@/modules/warranties/bot-route")
const { actions } = await import("@/modules/warranties/actions")
const { actAs, loadViewer } = await import("@/core/auth")
const { addDaysIso, todayIn } = await import("@/modules/budget/lib/dates")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-warranties-alice-${run}`
const bob = `test-warranties-bob-${run}`
const marker = `wty-${run}`

function as<T>(viewer: string | null, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    if (viewer) await sql`select set_config('app.user_id', ${viewer}, true)`
    return fn(sql)
  }) as Promise<T>
}

async function pgError(promise: Promise<unknown>) {
  try {
    await promise
  } catch (e) {
    return (e as { code?: string }).code
  }
  return null
}

type Handler = (request: Request) => Promise<Response>

async function call(handler: Handler, method: "GET" | "POST", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body)
  const response = await handler(
    new Request(`http://127.0.0.1:3303${path}`, {
      method,
      headers: { "content-type": "application/json", ...signedHeaders(SECRET, { method, path, body: raw }) },
      body: method === "POST" ? raw : undefined,
    }),
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, json: (await response.json()) as Record<string, any> }
}

const BOT_PATH = "/api/internal/budget-bot/warranty"
async function botCall(body: unknown, secret = BOT_SECRET) {
  const raw = JSON.stringify(body)
  const response = await warrantyPOST(
    new Request(`http://127.0.0.1:3303${BOT_PATH}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...budgetSigned(secret, { method: "POST", path: BOT_PATH, body: raw }, BUDGET_BOT_SIGNATURE_HEADERS) },
      body: raw,
    }),
  )
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, json: (await response.json()) as Record<string, any> }
}

async function insertFile(owner: string, name: string, mime = "image/jpeg") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

async function insertExpense(owner: string, account: string, amount: number, note: string, day = "2026-01-10") {
  const [row] = await admin<{ id: string }[]>`
    insert into budget_transactions (owner_id, account_id, amount_minor, occurred_on, note)
    values (${owner}, ${account}, ${amount}, ${day}, ${note}) returning id`
  return row!.id
}

let aliceItem = ""
let bobItem = ""
let aliceFile = ""
let bobFile = ""
let aliceAccount = ""
let bobAccount = ""
let aliceExpense = ""
let bobExpense = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceItem }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into warranties_items (name, shop, purchased_on, warranty_months, ends_on)
    values (${`Dyson ${marker}`}, 'Alza', '2025-01-14', 24, '2027-01-14') returning id`)
  ;[{ id: bobItem }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into warranties_items (name, purchased_on, ends_on) values (${`Bob ${marker}`}, '2025-01-01', '2027-01-01') returning id`)
  aliceFile = await insertFile(alice, `receipt-${marker}.jpg`)
  bobFile = await insertFile(bob, `bob-${marker}.jpg`)
  ;[{ id: aliceAccount }] = await admin<{ id: string }[]>`
    insert into budget_accounts (owner_id, name, currency) values (${alice}, ${`Alice ${marker}`}, 'CZK') returning id`
  ;[{ id: bobAccount }] = await admin<{ id: string }[]>`
    insert into budget_accounts (owner_id, name, currency) values (${bob}, ${`Bob ${marker}`}, 'CZK') returning id`
  aliceExpense = await insertExpense(alice, aliceAccount, -1299000, `Alza ${marker}`)
  bobExpense = await insertExpense(bob, bobAccount, -50000, `Bob ${marker}`)
})

afterAll(async () => {
  await admin`delete from budget_transactions where account_id in (${aliceAccount}, ${bobAccount})`
  await admin`delete from budget_accounts where id in (${aliceAccount}, ${bobAccount})`
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("warranties RLS", () => {
  it("creates an item for the viewer with the defaults", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, serial_number, notes, price_minor, currency, budget_transaction_id, reminders_from = current_date as fresh
      from warranties_items where id = ${aliceItem}`)
    expect(row).toEqual({ owner_id: alice, serial_number: "", notes: "", price_minor: null, currency: null, budget_transaction_id: null, fresh: true })
  })

  it("hides one user's purchases, files and claims from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into warranties_files (item_id, file_id, kind) values (${aliceItem}, ${aliceFile}, 'receipt')`)
    await as(alice, (sql) => sql`insert into warranties_claims (item_id, claimed_on, issue) values (${aliceItem}, '2026-01-02', 'Battery')`)
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from warranties_items where owner_id = ${alice}) as items,
             (select count(*)::int from warranties_files where owner_id = ${alice}) as files,
             (select count(*)::int from warranties_claims where owner_id = ${alice}) as claims`)
    expect(bobSees[0]).toEqual({ items: 0, files: 0, claims: 0 })
    const anon = await as(null, (sql) => sql`
      select (select count(*)::int from warranties_items) + (select count(*)::int from warranties_files)
           + (select count(*)::int from warranties_claims) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's rows", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update warranties_items set name = 'x' where id = ${aliceItem}`).count,
      deleted: (await sql`delete from warranties_items where id = ${aliceItem}`).count,
      files: (await sql`delete from warranties_files where item_id = ${aliceItem}`).count,
      claims: (await sql`update warranties_claims set outcome = 'rejected', resolved_on = '2026-02-01' where item_id = ${aliceItem}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0, files: 0, claims: 0 })
    expect(
      await pgError(as(bob, (sql) => sql`insert into warranties_items (owner_id, name, purchased_on, ends_on) values (${alice}, 'x', '2026-01-01', '2028-01-01')`)),
    ).toBe("42501")
  })

  it("refuses someone else's item, file or Budget transaction, even by a guessed id", async () => {
    // Her file or claim on Bob's item: the (owner_id, item_id) foreign key refuses it.
    expect(await pgError(as(alice, (sql) => sql`insert into warranties_files (item_id, file_id) values (${bobItem}, ${aliceFile})`))).toBe("23503")
    expect(await pgError(as(alice, (sql) => sql`insert into warranties_claims (item_id, claimed_on, issue) values (${bobItem}, '2026-01-01', 'x')`))).toBe(
      "23503",
    )
    // Bob's file as her receipt: the policy requires her own file, on insert and on update.
    expect(await pgError(as(alice, (sql) => sql`insert into warranties_files (item_id, file_id) values (${aliceItem}, ${bobFile})`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update warranties_files set file_id = ${bobFile} where item_id = ${aliceItem}`))).toBe("42501")
    // Bob's expense as what she paid with: refused on insert and on update; her own is fine.
    expect(
      await pgError(
        as(alice, (sql) => sql`
          insert into warranties_items (name, purchased_on, ends_on, budget_transaction_id)
          values ('x', '2026-01-01', '2028-01-01', ${bobExpense})`),
      ),
    ).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update warranties_items set budget_transaction_id = ${bobExpense} where id = ${aliceItem}`))).toBe("42501")
    const ok = await as(alice, (sql) => sql`update warranties_items set budget_transaction_id = ${aliceExpense} where id = ${aliceItem}`)
    expect(ok.count).toBe(1)
    await as(alice, (sql) => sql`update warranties_items set budget_transaction_id = null where id = ${aliceItem}`)
  })

  it("checks names, dates, prices, kinds and claim outcomes", async () => {
    const bad = (values: string) => pgError(as(alice, (sql) => sql.unsafe(`insert into warranties_items ${values}`)))
    expect(await bad(`(name, purchased_on, ends_on) values ('', '2026-01-01', '2028-01-01')`)).toBe("23514")
    expect(await bad(`(name, purchased_on, ends_on) values ('x', '2026-01-01', '2025-12-31')`)).toBe("23514")
    expect(await bad(`(name, purchased_on, ends_on, price_minor) values ('x', '2026-01-01', '2028-01-01', 100)`)).toBe("23514")
    expect(await bad(`(name, purchased_on, ends_on, price_minor, currency) values ('x', '2026-01-01', '2028-01-01', -1, 'CZK')`)).toBe("23514")
    expect(await bad(`(name, purchased_on, ends_on, warranty_months) values ('x', '2026-01-01', '2028-01-01', 0)`)).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`update warranties_files set kind = 'photo' where item_id = ${aliceItem}`))).toBe("23514")
    const claim = (sets: string) => pgError(as(alice, (sql) => sql.unsafe(`update warranties_claims set ${sets} where item_id = '${aliceItem}'`)))
    expect(await claim(`outcome = 'lost'`)).toBe("23514")
    // Open has no settled day; a settled one is never before the claim.
    expect(await claim(`resolved_on = '2026-02-01'`)).toBe("23514")
    expect(await claim(`outcome = 'repaired', resolved_on = '2025-12-01'`)).toBe("23514")
  })

  it("deleting a file unlinks it; deleting a purchase removes its claims and keeps the file", async () => {
    const extra = await insertFile(alice, `manual-${marker}.pdf`, "application/pdf")
    await as(alice, (sql) => sql`insert into warranties_files (item_id, file_id, kind) values (${aliceItem}, ${extra}, 'manual')`)
    await as(alice, (sql) => sql`delete from files_files where id = ${extra}`)
    const [left] = await as(alice, (sql) => sql`select count(*)::int as n from warranties_files where file_id = ${extra}`)
    expect(left!.n).toBe(0)

    const [{ id: temp }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into warranties_items (name, purchased_on, ends_on) values (${`Temp ${marker}`}, '2026-01-01', '2028-01-01') returning id`)
    await as(alice, (sql) => sql`insert into warranties_files (item_id, file_id) values (${temp}, ${aliceFile})`)
    await as(alice, (sql) => sql`insert into warranties_claims (item_id, claimed_on, issue) values (${temp}, '2026-01-02', 'x')`)
    await as(alice, (sql) => sql`delete from warranties_items where id = ${temp}`)
    const [after] = await as(alice, (sql) => sql`
      select (select count(*)::int from warranties_claims where item_id = ${temp}) as claims,
             (select count(*)::int from files_files where id = ${aliceFile}) as file`)
    expect(after).toEqual({ claims: 0, file: 1 })
  })

  it("accepts the 'warranty' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('warranty', ${`${aliceItem}:2027-01-14:30`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'warranty'`
    expect(row!.n).toBe(1)
  })
})

describe("warranties actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
  const base = { shop: "", price: null, serialNumber: "", notes: "", budgetTransactionId: null, files: [] }

  it("creates with the default 24 months, or an end date, linking her receipt and expense", async () => {
    const item = await asAlice(() =>
      actions.create.handler({
        ...base,
        name: `MacBook ${marker}`,
        shop: "iStyle",
        purchasedOn: "2025-08-31",
        price: { minor: 3299000, currency: "CZK" },
        period: { kind: "months", months: 6 },
        budgetTransactionId: aliceExpense,
        files: [{ fileId: aliceFile, kind: "receipt" }],
      }),
    )
    // 31 Aug + 6 months: the end of February.
    expect(item).toMatchObject({ endsOn: "2026-02-28", warrantyMonths: 6, periodLabel: "6 months", price: { minor: 3299000, currency: "CZK" } })
    expect(item.receipt?.id).toBe(aliceFile)
    expect(item.files.map((f) => [f.id, f.kind])).toEqual([[aliceFile, "receipt"]])
    // Linked; Budget itself (the expense's details, the link) is the site owner's module: see below.
    expect(item.budgetTransactionId).toBe(aliceExpense)

    const custom = await asAlice(() =>
      actions.create.handler({ ...base, name: `Kettle ${marker}`, purchasedOn: "2026-11-20", period: { kind: "until", endsOn: "2027-11-20" } }),
    )
    expect(custom).toMatchObject({ warrantyMonths: null, endsOn: "2027-11-20", periodLabel: "Custom end date" })
    const plain = await asAlice(() => actions.create.handler({ ...base, name: `Lamp ${marker}`, purchasedOn: "2026-11-20", period: { kind: "months", months: 24 } }))
    expect(plain.endsOn).toBe("2028-11-20")
  })

  it("won't take Bob's file or expense, or end before the purchase", async () => {
    await expect(
      asAlice(() => actions.create.handler({ ...base, name: "x", purchasedOn: "2026-01-01", period: { kind: "months", months: 24 }, files: [{ fileId: bobFile, kind: "receipt" }] })),
    ).rejects.toThrow(/no longer in Files/)
    await expect(
      asAlice(() => actions.create.handler({ ...base, name: "x", purchasedOn: "2026-01-01", period: { kind: "months", months: 24 }, budgetTransactionId: bobExpense })),
    ).rejects.toThrow(/doesn't exist anymore/)
    await expect(asAlice(() => actions.attachFiles.handler({ id: aliceItem, files: [{ fileId: bobFile, kind: "other" }] }))).rejects.toThrow(/no longer in Files/)
    await expect(
      asAlice(() => actions.create.handler({ ...base, name: "x", purchasedOn: "2026-01-01", period: { kind: "until", endsOn: "2025-12-31" } })),
    ).rejects.toThrow(/can't end before/)
  })

  it("update moves the end with the purchase day or the period and restarts reminders", async () => {
    await admin`update warranties_items set reminders_from = '2020-01-01' where id = ${aliceItem}`
    const moved = await asAlice(() => actions.update.handler({ id: aliceItem, period: { kind: "months", months: 36 } }))
    expect(moved).toMatchObject({ warrantyMonths: 36, endsOn: "2028-01-14" })
    const [row] = await admin`select reminders_from::text as d from warranties_items where id = ${aliceItem}`
    expect(row!.d).not.toBe("2020-01-01")
    const renamed = await asAlice(() => actions.update.handler({ id: aliceItem, purchasedOn: "2025-02-14", serialNumber: "SN-1" }))
    expect(renamed).toMatchObject({ endsOn: "2028-02-14", serialNumber: "SN-1" })
    await asAlice(() => actions.update.handler({ id: aliceItem, purchasedOn: "2025-01-14", period: { kind: "months", months: 24 } }))
  })

  it("files: a kind per file, unlinking leaves the file in Files", async () => {
    const extra = await insertFile(alice, `card-${marker}.pdf`, "application/pdf")
    const linked = await asAlice(() => actions.attachFiles.handler({ id: aliceItem, files: [{ fileId: extra, kind: "warranty" }] }))
    expect(linked.map((f) => f.kind)).toEqual(["receipt", "warranty"])
    expect(await asAlice(() => actions.setFileKind.handler({ id: aliceItem, fileId: extra, kind: "invoice" }))).toEqual({ kind: "invoice" })
    expect(await asAlice(() => actions.detachFile.handler({ id: aliceItem, fileId: extra }))).toEqual({ detached: 1 })
    const [file] = await admin`select count(*)::int as n from files_files where id = ${extra}`
    expect(file!.n).toBe(1)
  })

  it("claims: open marks it claimed; repaired brings the dates back, refunded ends it", async () => {
    const opened = await asAlice(() => actions.addClaim.handler({ id: aliceItem, claimedOn: "2026-01-05", issue: "Won't charge", outcome: "open", resolution: "" }))
    expect(opened.status).toMatchObject({ tone: "claimed", active: true, label: "Claim open" })
    expect(opened.nextReminder).toBeNull()
    const claim = opened.claims[0]!
    const repaired = await asAlice(() => actions.updateClaim.handler({ claimId: claim.id, outcome: "repaired", resolution: "New battery" }))
    expect(repaired.claims[0]).toMatchObject({ outcome: "repaired", resolvedOn: repaired.today, resolution: "New battery" })
    expect(repaired.status.tone).not.toBe("claimed")
    const refunded = await asAlice(() => actions.updateClaim.handler({ claimId: claim.id, outcome: "refunded" }))
    expect(refunded.status).toMatchObject({ tone: "claimed", active: false, label: "Refunded" })
    await expect(asAlice(() => actions.addClaim.handler({ id: aliceItem, claimedOn: "2099-01-01", issue: "x", outcome: "open", resolution: "" }))).rejects.toThrow(
      /future/,
    )
    await expect(asAlice(() => actions.addClaim.handler({ id: bobItem, claimedOn: "2026-01-01", issue: "x", outcome: "open", resolution: "" }))).rejects.toThrow()
    expect(await asAlice(() => actions.deleteClaim.handler({ claimId: claim.id }))).toEqual({ deleted: 1 })
  })

  it("lists active by end date and expired apart, finds by shop or serial, never Bob's", async () => {
    const { items: all } = await asAlice(() => actions.list.handler({ query: marker, view: "all", limit: 50 }))
    expect(all.length).toBeGreaterThanOrEqual(4)
    const { items: active } = await asAlice(() => actions.list.handler({ query: marker, view: "active", limit: 50 }))
    expect(active.every((i) => i.status.active)).toBe(true)
    expect(active.map((i) => i.endsOn)).toEqual([...active.map((i) => i.endsOn)].sort())
    const { items: expired } = await asAlice(() => actions.list.handler({ query: marker, view: "expired", limit: 50 }))
    expect(expired.map((i) => i.name)).toEqual([`MacBook ${marker}`]) // ended 28 Feb 2026
    const { items: bySerial } = await asAlice(() => actions.list.handler({ query: "SN-1", view: "all", limit: 50 }))
    expect(bySerial.map((i) => i.id)).toEqual([aliceItem])
    expect(await asAlice(() => actions.get.handler({ id: bobItem }))).toBeNull()
    expect(await asAlice(() => actions.delete.handler({ id: bobItem }))).toEqual({ deleted: 0 })
    const found = await asAlice(() => actions.findReceipt.handler({ query: `Dyson ${marker}` }))
    expect(found[0]).toMatchObject({ id: aliceItem, receipt: { id: aliceFile } })
  })
})

describe("as the site owner: Budget, osbot and the expense bot", () => {
  let owner = ""
  let createdOwner = false
  let due = ""
  let quiet = ""
  let claimed = ""
  let account = ""
  let expense = ""
  let s3: Record<string, string | undefined> = {}
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-warranties-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    // Dates count from the owner's today, not the database's current_date (UTC):
    // the two differ for an hour or two around midnight in Prague.
    const today = todayIn((await loadViewer(owner))!.timezone)
    const day = (n: number) => addDaysIso(today, n)
    // Ends in 28 days: its 30-day card was due two days ago, so it goes late.
    ;[{ id: due }] = await admin<{ id: string }[]>`
      insert into warranties_items (owner_id, name, shop, purchased_on, ends_on, warranty_months, reminders_from)
      values (${owner}, ${`Dyson ${marker}`}, 'Alza', ${day(-700)}, ${day(28)}, null, '2020-01-01') returning id`
    // Same, but added today: the passed stage is never sent.
    ;[{ id: quiet }] = await admin<{ id: string }[]>`
      insert into warranties_items (owner_id, name, purchased_on, ends_on, reminders_from)
      values (${owner}, ${`Fresh ${marker}`}, ${day(-700)}, ${day(28)}, ${day(1)}) returning id`
    // Claimed: never reminded.
    ;[{ id: claimed }] = await admin<{ id: string }[]>`
      insert into warranties_items (owner_id, name, purchased_on, ends_on, reminders_from)
      values (${owner}, ${`Claimed ${marker}`}, ${day(-700)}, ${day(28)}, '2020-01-01') returning id`
    await admin`insert into warranties_claims (owner_id, item_id, claimed_on, issue) values (${owner}, ${claimed}, ${day(-1)}, 'x')`
    ;[{ id: account }] = await admin<{ id: string }[]>`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`Shop ${marker}`}, 'CZK') returning id`
    expense = await insertExpense(owner, account, -249000, `Datart ${marker} · 99.00 EUR`, "2026-12-01")
    // No storage in tests: the photo is refused politely, the purchase still added.
    for (const key of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) {
      s3[key] = process.env[key]
      delete process.env[key]
    }
  })

  afterAll(async () => {
    for (const [key, value] of Object.entries(s3)) if (value !== undefined) process.env[key] = value
    s3 = {}
    await admin`delete from warranties_items where owner_id = ${owner} and name like ${`%${marker}%`}`
    await admin`delete from warranties_items where owner_id = ${owner} and budget_transaction_id = ${expense}`
    await admin`delete from budget_transactions where account_id = ${account}`
    await admin`delete from budget_accounts where id = ${account}`
    await admin`delete from osbot_deliveries where kind = 'warranty' and (key like ${`${due}:%`} or key like ${`${quiet}:%`})`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mine = (items: Record<string, any>[]) => items.filter((i) => [due, quiet, claimed, bobItem].includes(i.id))

  it("offers recent expenses only (no income, no transfers) for Paid with", async () => {
    await insertExpense(owner, account, 100000, `Refund ${marker}`, "2026-12-02")
    const options = await asOwner(() => actions.recentExpenses.handler({ query: marker, limit: 20 }))
    expect(options.map((o) => o.id)).toContain(expense)
    expect(options.every((o) => o.amountMinor > 0 && !o.note.startsWith("Refund"))).toBe(true)
  })

  it("rejects unsigned requests", async () => {
    const response = await routes.warrantiesRemindersDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/warranties/reminders/due"))
    expect(response.status).toBe(401)
  })

  it("sends a missed 30-day card late, once; none for a fresh or a claimed purchase", async () => {
    const path = "/api/internal/osbot/warranties/reminders/due"
    const first = await call(routes.warrantiesRemindersDueGET, "GET", path)
    expect(first.status).toBe(200)
    const cards = mine(first.json.items)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ id: due, name: `Dyson ${marker}`, shop: "Alza", stage: 30, daysLeft: 28, late: true })
    expect(cards[0]!.key).toMatch(new RegExp(`^${due}:\\d{4}-\\d{2}-\\d{2}:30$`))
    expect(cards[0]!.url).toMatch(new RegExp(`/app/warranties/${due}$`))
    expect(cards[0]!.receiptUrl).toBeNull()

    const ack = await call(routes.warrantiesRemindersAckPOST, "POST", "/api/internal/osbot/warranties/reminders/ack", {
      keys: [cards[0]!.key, `${bobItem}:2027-01-01:30`],
    })
    expect(ack.json).toEqual({ acked: 1 }) // Bob's key is skipped
    const again = await call(routes.warrantiesRemindersDueGET, "GET", path)
    expect(mine(again.json.items)).toEqual([])
    const badKey = await call(routes.warrantiesRemindersAckPOST, "POST", "/api/internal/osbot/warranties/reminders/ack", { keys: ["nope"] })
    expect(badKey.status).toBe(400)
  })

  it("/warranty finds a purchase by name, lists several and shows the overview", async () => {
    const one = await call(routes.warrantiesGET, "GET", `/api/internal/osbot/warranties?q=${encodeURIComponent(`Dyson ${marker}`)}`)
    expect(one.json).toMatchObject({ kind: "item", item: { id: due, shop: "Alza", tone: "ending", statusLabel: "Ends in 28 days", periodLabel: "Custom end date" } })
    const several = await call(routes.warrantiesGET, "GET", `/api/internal/osbot/warranties?q=${marker}`)
    expect(several.json.kind).toBe("matches")
    expect(several.json.items.map((i: { id: string }) => i.id)).toEqual(expect.arrayContaining([due, quiet, claimed]))
    const none = await call(routes.warrantiesGET, "GET", `/api/internal/osbot/warranties?q=zz-${marker}`)
    expect(none.json).toMatchObject({ kind: "none" })
    const overview = await call(routes.warrantiesGET, "GET", "/api/internal/osbot/warranties")
    expect(overview.json.kind).toBe("overview")
    expect(overview.json.ending).toBeGreaterThanOrEqual(2)
    const card = await call(routes.warrantiesCardGET, "GET", `/api/internal/osbot/warranties/card?id=${claimed}`)
    expect(card.json.item).toMatchObject({ id: claimed, tone: "claimed", statusLabel: "Claim open" })
    const gone = await call(routes.warrantiesCardGET, "GET", `/api/internal/osbot/warranties/card?id=${bobItem}`)
    expect(gone).toMatchObject({ status: 404, json: { error: "gone" } })
  })

  it("🛡 Add warranty from the expense bot: prefilled, linked, once; the photo refused without storage", async () => {
    expect((await botCall({ transactionId: expense }, "wrong-secret-wrong-secret-wrong-secret")).status).toBe(401)
    const image = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64)]).toString("base64")
    const added = await botCall({ transactionId: expense, name: "electric kettle", shop: "Datart", price: { minor: 9900, currency: "eur" }, image })
    expect(added.status).toBe(200)
    expect(added.json).toMatchObject({ name: "Electric kettle", created: true, months: 24, endsOn: "2028-12-01", endsLabel: "1 Dec 2028", photoSaved: false })
    expect(added.json.photoError).toMatch(/storage/i)
    const item = await asOwner(() => actions.get.handler({ id: added.json.id }))
    expect(item).toMatchObject({ shop: "Datart", purchasedOn: "2026-12-01", price: { minor: 9900, currency: "EUR" }, budgetTransactionId: expense })
    expect(item!.transaction).toMatchObject({ id: expense, amountMinor: 249000, currency: "CZK" })
    expect(item!.budgetHref).toMatch(/^\/app\/budget\/transactions\?month=2026-12&edit=/)

    const again = await botCall({ transactionId: expense })
    expect(again.json).toMatchObject({ id: added.json.id, created: false })

    // Without what the receipt said: the expense's own note (its "· 99.00 EUR" dropped) and amount.
    await admin`delete from warranties_items where id = ${added.json.id}`
    const bare = await botCall({ transactionId: expense })
    expect(bare.json).toMatchObject({ name: `Datart ${marker}`, created: true })
    const bareItem = await asOwner(() => actions.get.handler({ id: bare.json.id }))
    expect(bareItem!.price).toEqual({ minor: 249000, currency: "CZK" })

    expect(await botCall({ transactionId: bobExpense })).toMatchObject({ status: 404, json: { error: "gone" } })
    expect((await botCall({ transactionId: "not-a-uuid" })).status).toBe(400)
  })
})
