// Maintenance: RLS on maintenance_items and maintenance_log, the module
// actions (create / Done / Skip / Snooze / Undo, receipts, Log expense through
// Budget, other sources) and the osbot endpoints
// (/api/internal/osbot/maintenance/*) end to end: reminder cards going out
// once, Done and Snooze from Telegram. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = ["maintenance", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/maintenance/osbot-routes")
const { actions, MaintenanceInputError } = await import("@/modules/maintenance/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-maintenance-alice-${run}`
const bob = `test-maintenance-bob-${run}`
const marker = `mnt-${run}`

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

async function insertFile(owner: string, name: string, mime = "application/pdf") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

let aliceItem = ""
let bobItem = ""
let aliceFile = ""
let bobFile = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceItem }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into maintenance_items (title, category, schedule, every, unit, due_on)
    values (${`Boiler ${marker}`}, 'home', 'interval', 1, 'year', '2030-05-01') returning id`)
  ;[{ id: bobItem }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into maintenance_items (title, schedule, due_on) values (${`Bob ${marker}`}, 'once', '2030-01-01') returning id`)
  aliceFile = await insertFile(alice, `receipt-${marker}.pdf`)
  bobFile = await insertFile(bob, `bob-${marker}.pdf`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("maintenance RLS", () => {
  it("creates an item for the viewer with the defaults", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, remind_days, link, notes, snoozed_until, completed_on, reminders_from = current_date as fresh
      from maintenance_items where id = ${aliceItem}`)
    expect(row).toEqual({ owner_id: alice, remind_days: 7, link: "", notes: "", snoozed_until: null, completed_on: null, fresh: true })
  })

  it("hides one user's items and history from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into maintenance_log (item_id, done_on) values (${aliceItem}, '2020-05-01')`)
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from maintenance_items where owner_id = ${alice}) as items,
             (select count(*)::int from maintenance_log where owner_id = ${alice}) as log`)
    expect(bobSees[0]).toEqual({ items: 0, log: 0 })
    const anon = await as(null, (sql) => sql`
      select (select count(*)::int from maintenance_items) + (select count(*)::int from maintenance_log) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's rows", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update maintenance_items set title = 'x' where id = ${aliceItem}`).count,
      deleted: (await sql`delete from maintenance_items where id = ${aliceItem}`).count,
      log: (await sql`delete from maintenance_log where item_id = ${aliceItem}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0, log: 0 })
    expect(
      await pgError(as(bob, (sql) => sql`insert into maintenance_items (owner_id, title, schedule, due_on) values (${alice}, 'x', 'once', '2030-01-01')`)),
    ).toBe("42501")
  })

  it("refuses someone else's item or receipt, even by a guessed id", async () => {
    // Her entry on Bob's item: the (owner_id, item_id) foreign key refuses it.
    expect(await pgError(as(alice, (sql) => sql`insert into maintenance_log (item_id, done_on) values (${bobItem}, '2026-01-01')`))).toBe("23503")
    // Bob's file as her receipt: the policy requires her own file, on insert and on update.
    expect(
      await pgError(as(alice, (sql) => sql`insert into maintenance_log (item_id, done_on, file_id) values (${aliceItem}, '2026-01-01', ${bobFile})`)),
    ).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update maintenance_log set file_id = ${bobFile} where item_id = ${aliceItem}`))).toBe("42501")
    const ok = await as(alice, (sql) => sql`update maintenance_log set file_id = ${aliceFile} where item_id = ${aliceItem}`)
    expect(ok.count).toBe(1)
  })

  it("checks schedules, costs, links and lengths", async () => {
    const bad = (values: string) => pgError(as(alice, (sql) => sql.unsafe(`insert into maintenance_items ${values}`)))
    expect(await bad(`(title, schedule, due_on) values ('x', 'weekly', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on) values ('x', 'interval', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, every, unit, due_on) values ('x', 'interval', 0, 'month', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, every, unit, due_on) values ('x', 'interval', 1, 'fortnight', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, yearly_month, yearly_day, due_on) values ('x', 'yearly', 13, 1, '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, every, unit, yearly_month, yearly_day, due_on) values ('x', 'yearly', 1, 'year', 4, 1, '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on, completed_on) values ('x', 'yearly', '2030-01-01', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on, cost_minor) values ('x', 'once', '2030-01-01', 100)`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on, cost_minor, currency) values ('x', 'once', '2030-01-01', -1, 'CZK')`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on, link) values ('x', 'once', '2030-01-01', 'javascript:alert(1)')`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on, remind_days) values ('x', 'once', '2030-01-01', 366)`)).toBe("23514")
    expect(await bad(`(title, schedule, due_on) values ('', 'once', '2030-01-01')`)).toBe("23514")
    expect(await bad(`(title, schedule) values ('x', 'once')`)).toBe("23502")
  })

  it("deleting a receipt unlinks it; deleting an item removes its history and keeps the file", async () => {
    const extra = await insertFile(alice, `extra-${marker}.pdf`)
    const [{ id: entry }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into maintenance_log (item_id, done_on, file_id) values (${aliceItem}, '2020-06-01', ${extra}) returning id`)
    await as(alice, (sql) => sql`delete from files_files where id = ${extra}`)
    const [kept] = await admin`select file_id from maintenance_log where id = ${entry}`
    expect(kept!.file_id).toBeNull()

    const [{ id }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into maintenance_items (title, schedule, due_on) values (${`Gone ${marker}`}, 'once', '2030-01-01') returning id`)
    await as(alice, (sql) => sql`insert into maintenance_log (item_id, done_on, file_id) values (${id}, '2020-01-01', ${aliceFile})`)
    await as(alice, (sql) => sql`delete from maintenance_items where id = ${id}`)
    const [log] = await admin`select count(*)::int as n from maintenance_log where item_id = ${id}`
    expect(log!.n).toBe(0)
    const [file] = await admin`select count(*)::int as n from files_files where id = ${aliceFile}`
    expect(file!.n).toBe(1)
  })

  it("accepts the 'maintenance' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('maintenance', ${`${aliceItem}:2030-05-01:due`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'maintenance'`
    expect(row!.n).toBe(1)
  })
})

describe("maintenance actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)

  it("creates from the last time: logs it and counts the first due date from it", async () => {
    const item = await asAlice(() =>
      actions.create.handler({
        title: `Water filter ${marker}`,
        category: "home",
        schedule: { kind: "interval", every: 3, unit: "month" },
        lastDoneOn: "2026-11-30",
        cost: { minor: 49900, currency: "CZK" },
        link: "",
        notes: "",
        template: "home-water-filter",
      }),
    )
    expect(item).toMatchObject({ dueOn: "2027-02-28", remindDays: 7, lastDoneOn: "2026-11-30", scheduleLabel: "Every 3 months", template: "home-water-filter" })
    expect(item.log).toHaveLength(1)
    expect(item.log[0]).toMatchObject({ kind: "done", doneOn: "2026-11-30", dueOn: null })
    const templates = await asAlice(() => actions.templates.handler({}))
    expect(templates.find((t) => t.id === "home-water-filter")?.added).toBe(true)
    expect(templates.find((t) => t.id === "cz-stk")?.added).toBe(false)
  })

  it("puts a yearly date on its next day and needs a date for a one-off", async () => {
    const tax = await asAlice(() =>
      actions.create.handler({ title: `Tax ${marker}`, category: "money", schedule: { kind: "yearly", month: 5, day: 1 }, cost: null, link: "", notes: "", template: null }),
    )
    expect(tax.dueOn.slice(5)).toBe("05-01")
    expect(tax.dueOn >= tax.today).toBe(true)
    expect(tax.remindDays).toBe(30)
    await expect(
      asAlice(() => actions.create.handler({ title: "x", category: "other", schedule: { kind: "once" }, lastDoneOn: "2026-01-01", cost: null, link: "", notes: "", template: null })),
    ).rejects.toBeInstanceOf(MaintenanceInputError)
  })

  it("Done moves the due date on, logs cost, note and receipt; Undo puts it back", async () => {
    const before = await asAlice(() => actions.get.handler({ id: aliceItem }))
    const done = await asAlice(() =>
      actions.done.handler({ id: aliceItem, doneOn: before!.today, cost: { minor: 180000, currency: "CZK" }, note: "New gasket", fileId: aliceFile, logExpense: false }),
    )
    expect(done.item.dueOn).not.toBe("2030-05-01")
    expect(done.item.lastDoneOn).toBe(before!.today)
    const detail = await asAlice(() => actions.get.handler({ id: aliceItem }))
    expect(detail!.log[0]).toMatchObject({ id: done.logId, kind: "done", dueOn: "2030-05-01", cost: { minor: 180000, currency: "CZK" }, note: "New gasket" })
    expect(detail!.log[0]!.file?.id).toBe(aliceFile)

    const undone = await asAlice(() => actions.undo.handler({ logId: done.logId! }))
    expect(undone.item.dueOn).toBe("2030-05-01")
    const after = await asAlice(() => actions.get.handler({ id: aliceItem }))
    expect(after!.log.map((e) => e.id)).not.toContain(done.logId)
  })

  it("won't take Bob's file as a receipt, a future day, or undo an older entry", async () => {
    await expect(asAlice(() => actions.done.handler({ id: aliceItem, cost: null, note: "", fileId: bobFile, logExpense: false }))).rejects.toThrow(/no longer in Files/)
    await expect(asAlice(() => actions.done.handler({ id: aliceItem, doneOn: "2999-01-01", cost: null, note: "", fileId: null, logExpense: false }))).rejects.toThrow(/future/)
    // A day apart: the same Done twice within seconds is a double tap, logged once.
    const { today } = (await asAlice(() => actions.get.handler({ id: aliceItem })))!
    const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
    const first = await asAlice(() => actions.done.handler({ id: aliceItem, doneOn: yesterday, cost: null, note: "", fileId: null, logExpense: false }))
    const second = await asAlice(() => actions.done.handler({ id: aliceItem, cost: null, note: "", fileId: null, logExpense: false }))
    await expect(asAlice(() => actions.undo.handler({ logId: first.logId! }))).rejects.toThrow(/latest/)
    await asAlice(() => actions.undo.handler({ logId: second.logId! }))
    await asAlice(() => actions.undo.handler({ logId: first.logId! }))
    expect((await asAlice(() => actions.get.handler({ id: aliceItem })))!.dueOn).toBe("2030-05-01")
  })

  it("Skip moves to the next cycle; a one-off can't be skipped, Done finishes it", async () => {
    const skipped = await asAlice(() => actions.skip.handler({ id: aliceItem, note: "" }))
    expect(skipped.item.dueOn).toBe("2031-05-01")
    await asAlice(() => actions.undo.handler({ logId: skipped.logId! }))

    const once = await asAlice(() =>
      actions.create.handler({ title: `Passport photos ${marker}`, category: "admin", schedule: { kind: "once" }, dueOn: "2027-01-15", cost: null, link: "", notes: "", template: null }),
    )
    await expect(asAlice(() => actions.skip.handler({ id: once.id, note: "" }))).rejects.toThrow(/one-off/)
    const finished = await asAlice(() => actions.done.handler({ id: once.id, cost: null, note: "", fileId: null, logExpense: false }))
    expect(finished.item.completedOn).toBe(finished.today)
    expect(finished.item.status.tone).toBe("done")
    // A repeat within seconds is a double tap and gets the same entry back; a later Done is refused.
    const again = await asAlice(() => actions.done.handler({ id: once.id, cost: null, note: "", fileId: null, logExpense: false }))
    expect(again.logId).toBe(finished.logId)
    await admin`update maintenance_log set created_at = created_at - interval '1 minute' where id = ${finished.logId!}`
    await expect(asAlice(() => actions.done.handler({ id: once.id, cost: null, note: "", fileId: null, logExpense: false }))).rejects.toThrow(/already done/)
    const { items } = await asAlice(() => actions.list.handler({ query: marker, includeDone: false, limit: 50 }))
    expect(items.map((i) => i.id)).not.toContain(once.id)
  })

  it("Snooze parks it; a new due date clears the snooze and restarts reminders", async () => {
    const snoozed = await asAlice(() => actions.snooze.handler({ id: aliceItem, period: "month" }))
    expect(snoozed.item.snoozedUntil).toBe(snoozed.until)
    expect(snoozed.item.status.label).toBe("Snoozed")
    await admin`update maintenance_items set reminders_from = '2020-01-01' where id = ${aliceItem}`
    const moved = await asAlice(() => actions.update.handler({ id: aliceItem, dueOn: "2030-06-01" }))
    expect(moved).toMatchObject({ dueOn: "2030-06-01", snoozedUntil: null })
    const [row] = await admin`select reminders_from::text as d from maintenance_items where id = ${aliceItem}`
    expect(row!.d).not.toBe("2020-01-01")
  })

  it("Undo of Done or Skip puts back the snooze and the reminder start it had", async () => {
    await admin`update maintenance_items set snoozed_until = '2030-04-20', reminders_from = '2026-01-02' where id = ${aliceItem}`
    const state = async () =>
      (await admin`select due_on::text as due, snoozed_until::text as snoozed, reminders_from::text as from from maintenance_items where id = ${aliceItem}`)[0]
    const before = await state()
    const done = await asAlice(() => actions.done.handler({ id: aliceItem, cost: null, note: "", fileId: null, logExpense: false }))
    await asAlice(() => actions.undo.handler({ logId: done.logId! }))
    expect(await state()).toEqual(before)
    const skipped = await asAlice(() => actions.skip.handler({ id: aliceItem, note: "" }))
    await asAlice(() => actions.undo.handler({ logId: skipped.logId! }))
    expect(await state()).toEqual(before)
  })

  it("Undo of a Snooze puts back the snooze before it", async () => {
    await admin`update maintenance_items set snoozed_until = current_date + 3 where id = ${aliceItem}`
    const [{ d: earlier }] = (await admin`select snoozed_until::text as d from maintenance_items where id = ${aliceItem}`) as unknown as [{ d: string }]
    const snoozed = await asAlice(() => actions.snooze.handler({ id: aliceItem, period: "month" }))
    expect(snoozed.previousSnooze).toBe(earlier)
    const undone = await asAlice(() => actions.unsnooze.handler({ id: aliceItem, restore: snoozed.previousSnooze }))
    expect(undone.item.snoozedUntil).toBe(earlier)
    await asAlice(() => actions.unsnooze.handler({ id: aliceItem }))
    expect((await asAlice(() => actions.get.handler({ id: aliceItem })))!.snoozedUntil).toBeNull()
  })

  it("a double tap on Done logs it once", async () => {
    const [{ n: logsBefore }] = (await admin`select count(*)::int as n from maintenance_log where item_id = ${aliceItem}`) as unknown as [{ n: number }]
    const [{ d: dueBefore }] = (await admin`select due_on::text as d from maintenance_items where id = ${aliceItem}`) as unknown as [{ d: string }]
    const taps = await Promise.allSettled(
      [0, 1].map(() => asAlice(() => actions.done.handler({ id: aliceItem, cost: null, note: "", fileId: null, logExpense: false }))),
    )
    const [{ n: logsAfter }] = (await admin`select count(*)::int as n from maintenance_log where item_id = ${aliceItem}`) as unknown as [{ n: number }]
    expect(logsAfter - logsBefore).toBe(1)
    const ok = taps.filter((t) => t.status === "fulfilled")
    expect(ok.length).toBeGreaterThanOrEqual(1)
    const logId = (ok[0] as PromiseFulfilledResult<{ logId: string | null }>).value.logId!
    await asAlice(() => actions.undo.handler({ logId }))
    const [{ d: dueAfter }] = (await admin`select due_on::text as d from maintenance_items where id = ${aliceItem}`) as unknown as [{ d: string }]
    expect(dueAfter).toBe(dueBefore)
  })

  it("lists, finds by category and never shows Bob's", async () => {
    const { items } = await asAlice(() => actions.list.handler({ query: "home", includeDone: false, limit: 100 }))
    expect(items.map((i) => i.id)).toContain(aliceItem)
    expect(await asAlice(() => actions.get.handler({ id: bobItem }))).toBeNull()
    await expect(asAlice(() => actions.done.handler({ id: bobItem, cost: null, note: "", fileId: null, logExpense: false }))).rejects.toThrow(/doesn't exist/)
    expect(await asAlice(() => actions.delete.handler({ id: bobItem }))).toEqual({ deleted: 0 })
  })
})

describe("as the site owner: Budget, other sources and osbot", () => {
  let owner = ""
  let createdOwner = false
  let due = ""
  let quiet = ""
  let dueOn = ""
  let account = ""
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-maintenance-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    // Its 30-day window opened two days ago (whatever the owner's zone): due now, late.
    ;[{ id: due, due_on: dueOn }] = await admin<{ id: string; due_on: string }[]>`
      insert into maintenance_items (owner_id, title, category, schedule, every, unit, due_on, remind_days, reminders_from)
      values (${owner}, ${`STK ${marker}`}, 'car', 'interval', 2, 'year', current_date + 28, 30, '2020-01-01')
      returning id, due_on::text`
    // Same, but set up today: the passed window is never sent.
    ;[{ id: quiet }] = await admin<{ id: string }[]>`
      insert into maintenance_items (owner_id, title, schedule, due_on, remind_days, reminders_from)
      values (${owner}, ${`Fresh ${marker}`}, 'once', current_date + 28, 30, current_date + 1) returning id`
    ;[{ id: account }] = await admin<{ id: string }[]>`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`EUR ${marker}`}, 'EUR') returning id`
  })

  afterAll(async () => {
    await admin`delete from budget_transactions where account_id = ${account}`
    await admin`delete from budget_accounts where id = ${account}`
    await admin`delete from maintenance_items where owner_id = ${owner} and title like ${`%${marker}%`}`
    await admin`delete from osbot_deliveries where kind = 'maintenance' and key like ${`${due}:%`}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mine = (items: Record<string, any>[]) => items.filter((i) => i.id === due || i.id === quiet || i.id === bobItem)

  it("logs the cost as an expense in Budget, on an account in its currency, and Undo removes it", async () => {
    const done = await asOwner(() =>
      actions.done.handler({ id: quiet, cost: { minor: 4500, currency: "EUR" }, note: "", fileId: null, logExpense: true }),
    )
    expect(done.expenseError).toBeUndefined()
    expect(done.expense?.href).toMatch(/^\/app\/budget\/transactions\?month=\d{4}-\d{2}&edit=/)
    const [tx] = await admin`select account_id, amount_minor::int as amount, note, tags from budget_transactions where id = ${done.expense!.id}`
    expect(tx).toMatchObject({ account_id: account, amount: -4500, note: `Fresh ${marker}`, tags: ["maintenance"] })
    // Logging the same entry again returns the same transaction.
    expect((await asOwner(() => actions.logExpense.handler({ logId: done.logId! }))).id).toBe(done.expense!.id)

    await asOwner(() => actions.undo.handler({ logId: done.logId! }))
    const [gone] = await admin`select count(*)::int as n from budget_transactions where id = ${done.expense!.id}`
    expect(gone!.n).toBe(0)

    // No account in that currency: the Done stands, the expense says why.
    const other = await asOwner(() => actions.done.handler({ id: quiet, cost: { minor: 100, currency: "CHF" }, note: "", fileId: null, logExpense: true }))
    expect(other.expense).toBeNull()
    expect(other.expenseError).toMatch(/no CHF account/)
    await asOwner(() => actions.undo.handler({ logId: other.logId! }))
  })

  it("lists other modules' upcoming dates without copying them", async () => {
    const [{ id: doc }] = await admin<{ id: string }[]>`
      insert into documents_documents (owner_id, name, expires_on) values (${owner}, ${`Passport ${marker}`}, current_date + 10) returning id`
    try {
      const others = await asOwner(() => actions.otherSources.handler({ days: 30 }))
      expect(others.find((o) => o.id === doc)).toMatchObject({ source: "documents", title: `Passport ${marker}`, href: `/app/documents/${doc}` })
    } finally {
      await admin`delete from documents_documents where id = ${doc}`
    }
  })

  it("rejects unsigned requests", async () => {
    const response = await routes.maintenanceRemindersDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/maintenance/reminders/due"))
    expect(response.status).toBe(401)
  })

  it("sends a missed window card late, once", async () => {
    const first = await call(routes.maintenanceRemindersDueGET, "GET", "/api/internal/osbot/maintenance/reminders/due")
    expect(first.status).toBe(200)
    expect(first.json.reminderTime).toBe("10:00")
    const items = mine(first.json.items)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: due,
      title: `STK ${marker}`,
      category: "car",
      categoryLabel: "Car",
      emoji: "🚗",
      dueOn,
      stage: "window",
      late: true,
      scheduleLabel: "Every 2 years",
      once: false,
      key: `${due}:${dueOn}:window`,
    })
    expect(items[0].url).toMatch(new RegExp(`/app/maintenance/${due}$`))

    const ack = await call(routes.maintenanceRemindersAckPOST, "POST", "/api/internal/osbot/maintenance/reminders/ack", { keys: [items[0].key] })
    expect(ack.json.acked).toBe(1)
    const again = await call(routes.maintenanceRemindersDueGET, "GET", "/api/internal/osbot/maintenance/reminders/due")
    expect(mine(again.json.items)).toEqual([])

    expect((await call(routes.maintenanceRemindersAckPOST, "POST", "/api/internal/osbot/maintenance/reminders/ack", { keys: [`${bobItem}:2030-01-01:due`] })).json.acked).toBe(0)
    expect((await call(routes.maintenanceRemindersAckPOST, "POST", "/api/internal/osbot/maintenance/reminders/ack", { keys: ["nope"] })).status).toBe(400)
  })

  it("⏰ Snooze from Telegram: a card on the snooze day, once", async () => {
    const snooze = await call(routes.maintenanceSnoozePOST, "POST", "/api/internal/osbot/maintenance/snooze", { id: due, period: "week" })
    expect(snooze.status).toBe(200)
    expect(snooze.json).toMatchObject({ id: due, title: `STK ${marker}`, time: "10:00" })
    // Pretend the day has come (the bot was down, even).
    await admin`update maintenance_items set snoozed_until = current_date - 1 where id = ${due}`
    const first = await call(routes.maintenanceRemindersDueGET, "GET", "/api/internal/osbot/maintenance/reminders/due")
    const [card] = mine(first.json.items)
    expect(card).toMatchObject({ id: due, stage: "snooze", late: true })
    await call(routes.maintenanceRemindersAckPOST, "POST", "/api/internal/osbot/maintenance/reminders/ack", { keys: [card.key] })
    expect(mine((await call(routes.maintenanceRemindersDueGET, "GET", "/api/internal/osbot/maintenance/reminders/due")).json.items)).toEqual([])
  })

  it("✓ Done from Telegram moves the date on two years; ↩ Undo puts it back", async () => {
    const done = await call(routes.maintenanceDonePOST, "POST", "/api/internal/osbot/maintenance/done", { id: due })
    expect(done.status).toBe(200)
    expect(done.json.nextLabel).toMatch(/^Next: /)
    // Every 2 years from the day it was done (the owner's today).
    const [entry] = await admin`select (done_on + interval '2 years')::date::text as next from maintenance_log where id = ${done.json.logId}`
    expect(done.json.nextDueOn).toBe(entry!.next)
    const [row] = await admin`select due_on::text as d, snoozed_until from maintenance_items where id = ${due}`
    expect(row).toEqual({ d: done.json.nextDueOn, snoozed_until: null })
    const undo = await call(routes.maintenanceUndoPOST, "POST", "/api/internal/osbot/maintenance/undo", { logId: done.json.logId })
    expect(undo.json).toMatchObject({ id: due, dueOn })
  })

  it("says when the item is gone", async () => {
    const gone = await call(routes.maintenanceDonePOST, "POST", "/api/internal/osbot/maintenance/done", { id: bobItem })
    expect(gone.status).toBe(404)
    expect(gone.json.error).toBe("gone")
    const snooze = await call(routes.maintenanceSnoozePOST, "POST", "/api/internal/osbot/maintenance/snooze", { id: due, period: "year" })
    expect(snooze.status).toBe(400)
  })
})
