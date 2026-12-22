// The expense bot's internal API (/api/internal/budget-bot/*) end to end:
// signature checks (its own secret and headers), acting as the site owner, every
// endpoint against the real Budget tables, RLS (the bot can only ever touch the
// owner's budget).
// `pnpm test:db`. `admin` sets up fixtures, `app` connects as os_app; the route
// handlers use the app's own pool (DATABASE_URL, os_app).
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/lib/signed-request"
import { BUDGET_BOT_SIGNATURE_HEADERS } from "@/modules/budget/bot-api/lib"
import { signedHeaders as osbotHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()` so the build never prerenders
// them; outside Next there is no request scope for it, so it is stubbed here.
const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))

const SECRET = `budget-bot-test-${randomBytes(24).toString("hex")}`
process.env.BOT_EXPENSES_API_SECRET = SECRET
const OSBOT_SECRET = `osbot-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = OSBOT_SECRET

const routes = await import("@/modules/budget/bot-api/routes")
const { budgetBotStatus } = await import("@/modules/budget/bot-api/service")
const { actAs, loadViewer } = await import("@/core/auth")
const { setFxFetcher } = await import("@/modules/budget/fx/rates")
const { actions } = await import("@/modules/budget/actions")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
const startedAt = admin<{ now: Date }[]>`select now()`.then(([row]) => row!.now)

const run = randomBytes(4).toString("hex")
const bob = `test-budget-bot-bob-${run}`
const marker = `bb-${run}`
let owner = ""
let createdOwner = false
let previousBeat: { version: string; started_at: Date; last_beat_at: Date } | null = null
let bobAccount = ""
let bobTransaction = ""

type Handler = (request: Request) => Promise<Response>
const BASE = "http://127.0.0.1:3303"

function request(method: "GET" | "POST", path: string, body?: unknown, headers?: Record<string, string>) {
  const raw = body === undefined ? "" : JSON.stringify(body)
  const signed = headers ?? signedHeaders(SECRET, { method, path, body: raw }, BUDGET_BOT_SIGNATURE_HEADERS)
  return new Request(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...signed },
    body: method === "POST" ? raw : undefined,
  })
}

async function call(handler: Handler, method: "GET" | "POST", path: string, body?: unknown) {
  const response = await handler(request(method, path, body))
  // Loose on purpose: each test asserts the shape it cares about.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, json: (await response.json()) as Record<string, any> }
}

const P = "/api/internal/budget-bot"
const get = (handler: Handler, path: string) => call(handler, "GET", `${P}${path}`)
const post = (handler: Handler, path: string, body: unknown) => call(handler, "POST", `${P}${path}`, body)

beforeAll(async () => {
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-budget-bot-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  const [beat] = await admin`select version, started_at, last_beat_at from budget_bot_heartbeats where owner_id = ${owner}`
  previousBeat = (beat as typeof previousBeat) ?? null

  // Bob has his own budget with one expense the bot must never see or touch.
  await admin`
    insert into auth."user" (id, name, email, email_verified)
    values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
  const [acc] = await admin`
    insert into budget_accounts (owner_id, name, currency) values (${bob}, 'Bob bank', 'CZK') returning id`
  bobAccount = acc!.id
  const [tr] = await admin`
    insert into budget_transactions (owner_id, account_id, amount_minor, occurred_on, note)
    values (${bob}, ${bobAccount}, -77700, current_date, ${`bob ${marker}`}) returning id`
  bobTransaction = tr!.id
})

afterAll(async () => {
  setFxFetcher(null)
  await admin`delete from budget_transactions where owner_id = ${owner} and note like ${`%${marker}%`}`
  await admin`delete from budget_categories where owner_id = ${owner} and name like ${`%${marker}%`}`
  await admin`delete from budget_accounts where owner_id = ${owner} and name like ${`%${marker}%`}`
  // Stand-in ČNB rates this run may have cached must not outlive it.
  const since = await startedAt
  await admin`delete from budget_fx_rates where created_at >= ${since}`
  await admin`delete from budget_fx_days where checked_at >= ${since}`
  await admin`delete from budget_transactions where owner_id = ${bob}`
  await admin`delete from auth."user" where id = ${bob}`
  if (createdOwner) {
    await admin`delete from budget_transactions where owner_id = ${owner}`
    await admin`delete from auth."user" where id = ${owner}`
  } else if (previousBeat) {
    await admin`
      update budget_bot_heartbeats set version = ${previousBeat.version}, started_at = ${previousBeat.started_at},
             last_beat_at = ${previousBeat.last_beat_at} where owner_id = ${owner}`
  } else {
    await admin`delete from budget_bot_heartbeats where owner_id = ${owner}`
  }
  await Promise.all([admin.end(), app.end()])
})

// ---------------------------------------------------------------------------

describe("budget-bot API: signatures", () => {
  const path = `${P}/setup`

  it("accepts a request signed with its own secret and headers", async () => {
    expect((await call(routes.setupGET, "GET", path)).status).toBe(200)
  })

  it("refuses unsigned, tampered, stale, replayed and osbot-signed requests", async () => {
    expect((await routes.setupGET(new Request(`${BASE}${path}`))).status).toBe(401)

    const sign = (over: Partial<{ path: string; secret: string; timestamp: string }> = {}) =>
      signedHeaders(over.secret ?? SECRET, { method: "GET", path: over.path ?? path, body: "", timestamp: over.timestamp }, BUDGET_BOT_SIGNATURE_HEADERS)
    expect((await routes.setupGET(request("GET", path, undefined, sign({ path: `${P}/expenses/recent` })))).status).toBe(401)
    expect((await routes.setupGET(request("GET", path, undefined, sign({ secret: `${SECRET}x` })))).status).toBe(401)
    const stale = String(Math.floor(Date.now() / 1000) - 120)
    expect((await routes.setupGET(request("GET", path, undefined, sign({ timestamp: stale })))).status).toBe(401)

    const once = sign()
    expect((await routes.setupGET(request("GET", path, undefined, once))).status).toBe(200)
    expect((await routes.setupGET(request("GET", path, undefined, once))).status).toBe(401)

    // osbot's secret and headers open osbot's API only.
    expect((await routes.setupGET(request("GET", path, undefined, osbotHeaders(OSBOT_SECRET, { method: "GET", path, body: "" })))).status).toBe(401)
    expect((await routes.setupGET(request("GET", path, undefined, osbotHeaders(SECRET, { method: "GET", path, body: "" })))).status).toBe(401)
  })

  it("refuses a body that differs from the signed one", async () => {
    const p = `${P}/expenses/quick`
    const headers = signedHeaders(SECRET, { method: "POST", path: p, body: JSON.stringify({ text: "1 food" }) }, BUDGET_BOT_SIGNATURE_HEADERS)
    const req = new Request(`${BASE}${p}`, { method: "POST", headers, body: JSON.stringify({ text: `999 food evil ${marker}` }) })
    expect((await routes.quickPOST(req)).status).toBe(401)
    expect(await admin`select 1 from budget_transactions where note like ${`%evil ${marker}%`}`).toHaveLength(0)
  })

  it("is switched off without BOT_EXPENSES_API_SECRET, even with osbot's set", async () => {
    delete process.env.BOT_EXPENSES_API_SECRET
    try {
      connection.mockClear()
      expect((await call(routes.setupGET, "GET", path)).status).toBe(404)
      // Opted out of prerendering before the early return, or the build bakes it in.
      expect(connection).toHaveBeenCalledOnce()
    } finally {
      process.env.BOT_EXPENSES_API_SECRET = SECRET
    }
  })
})

// ---------------------------------------------------------------------------

let food = ""
let health = ""

describe("budget-bot API: setup", () => {
  it("returns the owner's timezone, the default account and expense categories only", async () => {
    const { status, json } = await get(routes.setupGET, "/setup")
    expect(status).toBe(200)
    expect(json.timezone).toBeTruthy()
    expect(json.today).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(json.defaultAccountId).toBeTruthy()
    expect(json.accounts.map((a: { id: string }) => a.id)).toContain(json.defaultAccountId)
    expect(json.currency).toMatch(/^[A-Z]{3}$/)
    const names = json.categories.map((c: { name: string }) => c.name)
    expect(names).toEqual(expect.arrayContaining(["Food", "Health", "Other"]))
    expect(names).not.toContain("Salary")
    food = json.categories.find((c: { name: string }) => c.name === "Food").id
    health = json.categories.find((c: { name: string }) => c.name === "Health").id
    // Nothing of Bob's.
    expect(json.accounts.map((a: { id: string }) => a.id)).not.toContain(bobAccount)
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: quick add", () => {
  it("saves '250 food lunch' as a Food expense for the site owner, with running totals", async () => {
    const { status, json } = await post(routes.quickPOST, "/expenses/quick", { text: `250 food lunch ${marker}` })
    expect(status).toBe(200)
    expect(json.status).toBe("created")
    expect(json.matchedBy).toBe("name")
    expect(json.expense).toMatchObject({ amountMinor: 25000, categoryId: food, categoryName: "Food", note: `lunch ${marker}` })
    expect(json.totals.day.CZK).toBeGreaterThanOrEqual(25000)
    expect(json.totals.monthTotals.CZK).toBeGreaterThanOrEqual(json.totals.day.CZK)
    const [row] = await admin`select owner_id, amount_minor::int, transfer_id from budget_transactions where id = ${json.expense.id}`
    expect(row).toMatchObject({ owner_id: owner, amount_minor: -25000, transfer_id: null })
  })

  it("returns a draft instead of saving when no category is clear", async () => {
    const note = `mystery ${marker}`
    const { status, json } = await post(routes.quickPOST, "/expenses/quick", { text: `89,90 ${note}` })
    expect(status).toBe(200)
    expect(json).toMatchObject({ status: "needs_category", draft: { amountMinor: 8990, note } })
    expect(await admin`select 1 from budget_transactions where note = ${note}`).toHaveLength(0)
  })

  it("files a note under the category it got before", async () => {
    const note = `pills ${marker}`
    await post(routes.createPOST, "/expenses", { amountMinor: 1000, categoryId: health, note })
    const { json } = await post(routes.quickPOST, "/expenses/quick", { text: `120 ${note.toUpperCase()}` })
    expect(json).toMatchObject({ status: "created", matchedBy: "note", expense: { categoryId: health, amountMinor: 12000 } })
  })

  it("refuses income and nonsense with a message the bot can show", async () => {
    const income = await post(routes.quickPOST, "/expenses/quick", { text: `+500 ${marker}` })
    expect(income.status).toBe(422)
    expect(income.json).toMatchObject({ error: "not_expense" })
    const nonsense = await post(routes.quickPOST, "/expenses/quick", { text: "hello" })
    expect(nonsense.status).toBe(400)
    expect(nonsense.json.message).toBeTruthy()
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: one expense", () => {
  let id = ""

  it("creates, reads, edits and deletes through the Budget module", async () => {
    const created = await post(routes.createPOST, "/expenses", { amountMinor: 4550, categoryId: food, note: `bread ${marker}` })
    expect(created.status).toBe(200)
    id = created.json.expense.id
    expect(created.json.expense).toMatchObject({ amountMinor: 4550, currency: "CZK", categoryName: "Food" })

    const got = await get(routes.expenseGET, `/expense?id=${id}`)
    expect(got.json.expense.id).toBe(id)

    const amount = await post(routes.updatePOST, "/expense/update", { id, amountMinor: 5000 })
    expect(amount.json.expense).toMatchObject({ amountMinor: 5000, categoryId: food, note: `bread ${marker}` })
    const moved = await post(routes.updatePOST, "/expense/update", { id, categoryId: health, note: "" })
    expect(moved.json.expense).toMatchObject({ amountMinor: 5000, categoryId: health, note: "" })
    const [row] = await admin`select amount_minor::int, note from budget_transactions where id = ${id}`
    expect(row).toEqual({ amount_minor: -5000, note: "" })

    const deleted = await post(routes.deletePOST, "/expense/delete", { id })
    expect(deleted.json.expense).toMatchObject({ id, amountMinor: 5000 })
    expect(await admin`select 1 from budget_transactions where id = ${id}`).toHaveLength(0)

    const gone = await get(routes.expenseGET, `/expense?id=${id}`)
    expect(gone).toMatchObject({ status: 404, json: { error: "gone" } })
    expect((await post(routes.deletePOST, "/expense/delete", { id })).status).toBe(404)
  })

  it("only takes spending categories", async () => {
    const [salary] = await admin`select id from budget_categories where owner_id = ${owner} and kind = 'income' limit 1`
    const refused = await post(routes.createPOST, "/expenses", { amountMinor: 100, categoryId: salary!.id, note: marker })
    expect(refused).toMatchObject({ status: 422, json: { error: "no_category" } })
    const bad = await post(routes.createPOST, "/expenses", { amountMinor: -100, note: marker })
    expect(bad.status).toBe(400)
  })

  it("can't see, change or delete anyone else's transactions (RLS)", async () => {
    expect((await get(routes.expenseGET, `/expense?id=${bobTransaction}`)).status).toBe(404)
    expect((await post(routes.updatePOST, "/expense/update", { id: bobTransaction, amountMinor: 1 })).status).toBe(404)
    expect((await post(routes.deletePOST, "/expense/delete", { id: bobTransaction })).status).toBe(404)
    const [row] = await admin`select owner_id, amount_minor::int from budget_transactions where id = ${bobTransaction}`
    expect(row).toEqual({ owner_id: bob, amount_minor: -77700 })
    // And Bob's own session never sees what the bot saved for the owner.
    const seen = await app.begin(async (sql) => {
      await sql`select set_config('app.user_id', ${bob}, true)`
      return sql`select 1 from budget_transactions where note like ${`%${marker}%`} and owner_id <> ${bob}`
    })
    expect(seen).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: lists", () => {
  it("pages recent expenses newest first with a total", async () => {
    const first = await get(routes.recentGET, "/expenses/recent?limit=2&offset=0")
    expect(first.status).toBe(200)
    expect(first.json.items).toHaveLength(2)
    expect(first.json.total).toBeGreaterThanOrEqual(3)
    const second = await get(routes.recentGET, "/expenses/recent?limit=2&offset=2")
    expect(second.json.items[0].id).not.toBe(first.json.items[0].id)
    expect(first.json.items.every((x: { amountMinor: number }) => x.amountMinor > 0)).toBe(true)
  })

  it("lists a date range oldest first, spending only", async () => {
    const { json: setup } = await get(routes.setupGET, "/setup")
    const { status, json } = await get(routes.rangeGET, `/expenses/range?from=${setup.today}&to=${setup.today}`)
    expect(status).toBe(200)
    const notes = json.items.map((x: { note: string }) => x.note)
    expect(notes).toContain(`lunch ${marker}`)
    expect(json.items.every((x: { occurredOn: string }) => x.occurredOn === setup.today)).toBe(true)
    expect(notes).not.toContain(`bob ${marker}`)
    const backwards = await get(routes.rangeGET, `/expenses/range?from=2026-11-02&to=2026-11-01`)
    expect(backwards.status).toBe(400)
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: income", () => {
  it("saves '+25000 salary' as income in an income category, with the month's income", async () => {
    const { status, json } = await post(routes.quickPOST, "/expenses/quick", { text: `25000 salary ${marker}`, kind: "income" })
    expect(status).toBe(200)
    expect(json).toMatchObject({ status: "created", expense: { kind: "income", amountMinor: 2500000, categoryName: "Salary", original: null } })
    expect(json.totals.monthIncome.CZK).toBeGreaterThanOrEqual(2500000)
    const id = json.expense.id
    const [row] = await admin`select amount_minor::int from budget_transactions where id = ${id}`
    expect(row!.amount_minor).toBe(2500000)

    // Its card works like an expense's: amount stays income, the category must be an income one.
    const edited = await post(routes.updatePOST, "/expense/update", { id, amountMinor: 2600000 })
    expect(edited.json.expense).toMatchObject({ kind: "income", amountMinor: 2600000 })
    const wrong = await post(routes.updatePOST, "/expense/update", { id, categoryId: food })
    expect(wrong).toMatchObject({ status: 422, json: { error: "no_category" } })
    // Never in the spending lists.
    const { json: setup } = await get(routes.setupGET, "/setup")
    const day = await get(routes.rangeGET, `/expenses/range?from=${setup.today}&to=${setup.today}`)
    expect(day.json.items.map((x: { id: string }) => x.id)).not.toContain(id)
    expect(setup.incomeCategories.map((c: { name: string }) => c.name)).toContain("Salary")
    expect((await post(routes.deletePOST, "/expense/delete", { id })).json.expense).toMatchObject({ id, kind: "income" })
  })

  it("returns an income draft without a clear category", async () => {
    const { json } = await post(routes.quickPOST, "/expenses/quick", { text: `500 from mum ${marker}`, kind: "income" })
    expect(json).toMatchObject({ status: "needs_category", draft: { kind: "income", amountMinor: 50000 } })
    const refused = await post(routes.createPOST, "/expenses", { amountMinor: 100, categoryId: food, note: marker, kind: "income" })
    expect(refused).toMatchObject({ status: 422, json: { error: "no_category" } })
  })
})

// ---------------------------------------------------------------------------

/** A stand-in for ČNB's daily file: every requested day fixes on itself (or the weekday before). */
function stubCnb() {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  setFxFetcher(async (url) => {
    const m = /daily\.txt\?date=(\d{2})\.(\d{2})\.(\d{4})$/.exec(url)
    if (!m) return ""
    const d = new Date(`${m[3]}-${m[2]}-${m[1]}T00:00:00Z`)
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1)
    const iso = d.toISOString().slice(0, 10)
    const header = `${Number(iso.slice(8))} ${months[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)} #1`
    return `${header}\nCountry|Currency|Amount|Code|Rate\nEMU|euro|1|EUR|25.000\nUSA|dollar|1|USD|20.000\nUK|pound|1|GBP|30.000\nSwitzerland|franc|1|CHF|26.000\nPoland|zloty|1|PLN|6.000\n`
  })
}

describe("budget-bot API: other currencies", () => {
  it("saves into an open account in that currency", async () => {
    const [eur] = await admin`select id from budget_accounts where owner_id = ${owner} and currency = 'EUR' and not archived`
    if (!eur) await admin`insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`Euro ${marker}`}, 'EUR')`
    const { json } = await post(routes.quickPOST, "/expenses/quick", { text: `12 food ${marker}`, currency: "EUR" })
    expect(json).toMatchObject({ status: "created", expense: { amountMinor: 1200, currency: "EUR", original: null, note: marker } })
  })

  it("converts into the default account at the ČNB rate otherwise, keeping the original in the note", async () => {
    stubCnb()
    const held = await admin`select distinct currency from budget_accounts where owner_id = ${owner} and not archived`
    const currency = ["USD", "GBP", "CHF", "PLN"].find((c) => !held.some((h) => h.currency === c))
    if (!currency) return // the owner has accounts in all of them: nothing to convert
    const { status, json } = await post(routes.quickPOST, "/expenses/quick", { text: `12 food ${marker}`, currency })
    expect(status).toBe(200)
    expect(json.expense).toMatchObject({ currency: "CZK", note: marker, original: { amountMinor: 1200, currency } })
    expect(json.expense.amountMinor).toBeGreaterThan(1200)
    const id = json.expense.id
    const [row] = await admin`select note from budget_transactions where id = ${id}`
    expect(row!.note).toBe(`${marker} · 12.00 ${currency}`)

    // "15" edits the original amount; a note edit keeps it; "320 CZK" makes it plain.
    const more = await post(routes.updatePOST, "/expense/update", { id, amountMinor: 1500 })
    expect(more.json.expense).toMatchObject({ original: { amountMinor: 1500, currency } })
    // Same rate, so 15 is 15/12 of 12 (± rounding).
    expect(Math.abs(more.json.expense.amountMinor - (json.expense.amountMinor * 15) / 12)).toBeLessThanOrEqual(1)
    const noted = await post(routes.updatePOST, "/expense/update", { id, note: `dinner ${marker}` })
    expect(noted.json.expense).toMatchObject({ note: `dinner ${marker}`, original: { amountMinor: 1500, currency } })

    // The note it was filed under is learned without the original amount.
    const again = await post(routes.quickPOST, "/expenses/quick", { text: `5 dinner ${marker}`, currency })
    expect(again.json).toMatchObject({ status: "created", matchedBy: "note", expense: { categoryId: food } })

    const plain = await post(routes.updatePOST, "/expense/update", { id, amountMinor: 32000, currency: "CZK" })
    expect(plain.json.expense).toMatchObject({ amountMinor: 32000, original: null, note: `dinner ${marker}` })
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: counted like Budget's overview", () => {
  it("nets a refund against its category in the running totals, as the overview does", async () => {
    stubCnb()
    const { json: setup } = await get(routes.setupGET, "/setup")
    const today: string = setup.today
    const [account] = await admin`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`Refunds ${marker}`}, 'CZK') returning id`
    const category = async (name: string, parent: string | null = null) => {
      const [row] = await admin`
        insert into budget_categories (owner_id, name, kind, parent_id) values (${owner}, ${`${name} ${marker}`}, 'expense', ${parent}) returning id`
      return row!.id as string
    }
    const clothes = await category("Clothes")
    const shoes = await category("Shoes", clothes)
    const gadgets = await category("Gadgets")
    const add = async (categoryId: string, amount: number, note: string) => {
      const [row] = await admin`
        insert into budget_transactions (owner_id, account_id, category_id, amount_minor, occurred_on, note)
        values (${owner}, ${account!.id}, ${categoryId}, ${amount}, ${today}, ${`${note} ${marker}`}) returning id`
      return row!.id as string
    }

    const jacket = await add(clothes, -100000, "jacket")
    const before = (await get(routes.expenseGET, `/expense?id=${jacket}`)).json.totals
    // Money back for shoes (a subcategory: it rolls up into Clothes), and for a
    // gadget bought last month: it lowers no spending this month, it's money in.
    const refund = await add(shoes, 30000, "shoes back")
    await add(gadgets, 50000, "gadget back")
    const { status, json } = await get(routes.expenseGET, `/expense?id=${jacket}`)
    expect(status).toBe(200)
    const after = json.totals
    expect(after.day.CZK - before.day.CZK).toBe(-30000)
    expect(after.monthTotals.CZK - before.monthTotals.CZK).toBe(-30000)
    expect((after.monthIncome.CZK ?? 0) - (before.monthIncome.CZK ?? 0)).toBe(50000)

    // The same numbers as the web app's overview for the month.
    const viewer = (await loadViewer(owner))!
    const overview = await actAs(viewer, () => actions.overview.handler({ month: after.month }))
    expect(overview.baseCurrency).toBe("CZK")
    expect(after.monthTotals.CZK).toBe(overview.expenseMinor)
    expect(after.monthIncome.CZK ?? 0).toBe(overview.incomeMinor)

    // The overviews' range brings the refund along, under its top-level category; the plain one stays spending only.
    const all = await get(routes.rangeGET, `/expenses/range?from=${today}&to=${today}&entries=all`)
    expect(all.json.baseCurrency).toBe("CZK")
    expect(all.json.items.find((x: { id: string }) => x.id === refund)).toMatchObject({
      kind: "income",
      amountMinor: 30000,
      categoryId: shoes,
      groupId: clothes,
      groupName: `Clothes ${marker}`,
      baseAmountMinor: 30000,
    })
    const plain = await get(routes.rangeGET, `/expenses/range?from=${today}&to=${today}`)
    expect(plain.json.items.map((x: { id: string }) => x.id)).not.toContain(refund)
    expect(plain.json.items.find((x: { id: string }) => x.id === jacket)).toMatchObject({ groupId: clothes, baseAmountMinor: 100000 })
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: transfers", () => {
  it("moves money to a named account through Budget's transfer, and undoes it", async () => {
    const [savings] = await admin`
      insert into budget_accounts (owner_id, name, kind, currency) values (${owner}, ${`Savings ${marker}`}, 'savings', 'CZK') returning id`
    const { status, json } = await post(routes.transferPOST, "/transfer", { amountMinor: 200000, to: `savings ${marker}`, note: marker })
    expect(status).toBe(200)
    expect(json).toMatchObject({ status: "created", transfer: { amountMinor: 200000, currency: "CZK", to: { id: savings!.id, balanceMinor: 200000 } } })
    const legs = await admin`select amount_minor::int, transfer_id from budget_transactions where transfer_id = ${json.transfer.id}`
    expect(legs.map((l) => l.amount_minor).sort()).toEqual([-200000, 200000])
    // Not spending.
    const recent = await get(routes.recentGET, "/expenses/recent?limit=50")
    expect(recent.json.items.some((x: { note: string; amountMinor: number }) => x.note === marker && x.amountMinor === 200000)).toBe(false)

    const undone = await post(routes.transferUndoPOST, "/transfer/undo", { id: json.transfer.id })
    expect(undone.json.transfer).toMatchObject({ id: json.transfer.id, to: { balanceMinor: 0 } })
    expect(await admin`select 1 from budget_transactions where transfer_id = ${json.transfer.id}`).toHaveLength(0)
    expect((await post(routes.transferUndoPOST, "/transfer/undo", { id: json.transfer.id })).status).toBe(404)
  })

  it("offers the accounts to pick from when the target is missing or unknown", async () => {
    const { json } = await post(routes.transferPOST, "/transfer", { amountMinor: 100, to: `nowhere ${marker}` })
    expect(json.status).toBe("needs_account")
    expect(json.draft.unmatched).toBe(`nowhere ${marker}`)
    expect(json.draft.accounts.every((a: { currency: string }) => a.currency === json.draft.currency)).toBe(true)
    expect(json.draft.accounts.map((a: { id: string }) => a.id)).not.toContain(json.draft.from.id)
    const unknown = await post(routes.transferPOST, "/transfer", { amountMinor: 100, from: `nowhere ${marker}`, to: "savings" })
    expect(unknown).toMatchObject({ status: 422, json: { error: "no_account" } })
    // Bob's accounts are never offered or used.
    expect((await post(routes.transferPOST, "/transfer", { amountMinor: 100, toAccountId: bobAccount })).status).toBe(422)
  })
})

// ---------------------------------------------------------------------------

describe("budget-bot API: heartbeat", () => {
  it("records the bot's heartbeat for the Bots panel", async () => {
    const startedAt = new Date(Date.now() - 60_000).toISOString()
    expect((await post(routes.heartbeatPOST, "/heartbeat", { version: marker, startedAt })).status).toBe(200)
    const viewer = (await loadViewer(owner))!
    const status = await actAs(viewer, () => budgetBotStatus())
    expect(status).toMatchObject({ configured: true, connected: true, version: marker, startedAt })
  })

  it("the registry accepts budget-bot as a stats source", async () => {
    const [row] = await admin`
      insert into bots_bots (owner_id, name, stats_source) values (${bob}, ${`Expenses ${run}`}, 'budget-bot') returning stats_source`
    expect(row!.stats_source).toBe("budget-bot")
  })
})
