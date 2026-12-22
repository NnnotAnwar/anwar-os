// Lent & borrowed: RLS on loans_loans (with the person and photo ownership
// checks), the module actions (create, quick add from one line, Returned /
// Write off / Reopen, snooze, Add to People, Log in Budget) and the osbot
// endpoints (/api/internal/osbot/loans/*) end to end: reminder cards going
// out once, Returned and a week more from Telegram, and the 🤝 Lent capture
// destination. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = ["loans", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/loans/osbot-routes")
const { actions, LoanInputError } = await import("@/modules/loans/actions")
const { capture, undoCapture } = await import("@/modules/osbot/capture")
const { loansLine } = await import("@/modules/osbot/loans")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-loans-alice-${run}`
const bob = `test-loans-bob-${run}`
const marker = `loan-${run}`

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

async function insertFile(owner: string, name: string, mime = "image/jpeg") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

let alicePerson = ""
let bobPerson = ""
let aliceLoan = ""
let alicePhoto = ""
let bobPhoto = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: alicePerson }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into people_people (name) values (${`Petr ${marker}`}) returning id`)
  ;[{ id: bobPerson }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into people_people (name) values (${`Bob's friend ${marker}`}) returning id`)
  ;[{ id: aliceLoan }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into loans_loans (direction, what, name, person_id, remind_on)
    values ('lent', ${`Drill ${marker}`}, 'Petr', ${alicePerson}, current_date + 14) returning id`)
  alicePhoto = await insertFile(alice, `drill-${marker}.jpg`)
  bobPhoto = await insertFile(bob, `bob-${marker}.jpg`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("loans RLS", () => {
  it("creates an entry for the viewer with the defaults", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, status, note, amount_minor, closed_on, started_on = current_date as today, reminders_from = current_date as fresh
      from loans_loans where id = ${aliceLoan}`)
    expect(row).toEqual({ owner_id: alice, status: "out", note: "", amount_minor: null, closed_on: null, today: true, fresh: true })
  })

  it("hides one user's entries from another and from anonymous sessions", async () => {
    const [bobSees] = await as(bob, (sql) => sql`select count(*)::int as n from loans_loans where owner_id = ${alice}`)
    expect(bobSees!.n).toBe(0)
    const [anon] = await as(null, (sql) => sql`select count(*)::int as n from loans_loans`)
    expect(anon!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's rows", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update loans_loans set what = 'x' where id = ${aliceLoan}`).count,
      deleted: (await sql`delete from loans_loans where id = ${aliceLoan}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0 })
    expect(
      await pgError(as(bob, (sql) => sql`insert into loans_loans (owner_id, direction, what, name, remind_on) values (${alice}, 'lent', 'x', 'x', current_date)`)),
    ).toBe("42501")
  })

  it("refuses someone else's person or photo, even by a guessed id", async () => {
    const insert = (person: string | null, photo: string | null) =>
      as(alice, (sql) => sql`
        insert into loans_loans (direction, what, name, person_id, photo_file_id, remind_on)
        values ('lent', 'x', 'x', ${person}, ${photo}, current_date)`)
    expect(await pgError(insert(bobPerson, null))).toBe("42501")
    expect(await pgError(insert(null, bobPhoto))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update loans_loans set person_id = ${bobPerson} where id = ${aliceLoan}`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update loans_loans set photo_file_id = ${bobPhoto} where id = ${aliceLoan}`))).toBe("42501")
    const ok = await as(alice, (sql) => sql`update loans_loans set photo_file_id = ${alicePhoto} where id = ${aliceLoan}`)
    expect(ok.count).toBe(1)
  })

  it("checks directions, money, names, dates and the closed day", async () => {
    const bad = (values: string) => pgError(as(alice, (sql) => sql.unsafe(`insert into loans_loans ${values}`)))
    const ok = "(direction, what, name, remind_on)"
    expect(await bad(`${ok} values ('given', 'x', 'x', current_date)`)).toBe("23514")
    expect(await bad(`${ok} values ('lent', '', 'x', current_date)`)).toBe("23514") // neither a thing nor money
    expect(await bad(`${ok} values ('lent', 'x', '', current_date)`)).toBe("23514")
    expect(await bad(`(direction, name, amount_minor, remind_on) values ('lent', 'x', 500, current_date)`)).toBe("23514") // no currency
    expect(await bad(`(direction, name, amount_minor, currency, remind_on) values ('lent', 'x', 0, 'CZK', current_date)`)).toBe("23514")
    expect(await bad(`(direction, name, amount_minor, currency, remind_on) values ('lent', 'x', 500, 'czk', current_date)`)).toBe("23514")
    expect(await bad(`(direction, what, name, started_on, expected_on, remind_on) values ('lent', 'x', 'x', current_date, current_date - 1, current_date)`)).toBe("23514")
    expect(await bad(`(direction, what, name, status, remind_on) values ('lent', 'x', 'x', 'returned', current_date)`)).toBe("23514") // returned needs a day
    expect(await bad(`(direction, what, name, closed_on, remind_on) values ('lent', 'x', 'x', current_date, current_date)`)).toBe("23514")
  })

  it("deleting the person or the photo unlinks them and keeps the entry", async () => {
    const [{ id: person }] = await as(alice, (sql) => sql<{ id: string }[]>`insert into people_people (name) values (${`Gone ${marker}`}) returning id`)
    const photo = await insertFile(alice, `gone-${marker}.jpg`)
    const [{ id }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into loans_loans (direction, what, name, person_id, photo_file_id, remind_on)
      values ('borrowed', 'Ladder', 'Gone', ${person}, ${photo}, current_date) returning id`)
    await as(alice, (sql) => sql`delete from people_people where id = ${person}`)
    await as(alice, (sql) => sql`delete from files_files where id = ${photo}`)
    const [row] = await as(alice, (sql) => sql`select person_id, photo_file_id, name from loans_loans where id = ${id}`)
    expect(row).toEqual({ person_id: null, photo_file_id: null, name: "Gone" })
  })

  it("accepts the 'loan' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('loan', ${`${aliceLoan}:2030-01-01`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'loan'`
    expect(row!.n).toBe(1)
  })
})

describe("loans actions", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
  const asBob = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(bob))!, fn)

  it("creates money lent to a People person, reminding after N days", async () => {
    const loan = await asAlice(() =>
      actions.create.handler({
        direction: "lent",
        what: "",
        amount: { minor: 150000, currency: "CZK" },
        personId: alicePerson,
        addToPeople: false,
        expectedOn: null,
        remindAfterDays: 10,
        note: "",
        photoFileId: null,
      }),
    )
    expect(loan).toMatchObject({ direction: "lent", personId: alicePerson, name: `Petr ${marker}`, status: "out", amount: { minor: 150000, currency: "CZK" } })
    const [row] = await admin`select (remind_on - started_on)::int as days from loans_loans where id = ${loan.id}`
    expect(row!.days).toBe(10)
    // Shows on Petr's page, with the money netted against what's borrowed from him.
    await asAlice(() =>
      actions.create.handler({
        direction: "borrowed",
        what: "",
        amount: { minor: 50000, currency: "CZK" },
        personId: alicePerson,
        addToPeople: false,
        expectedOn: null,
        note: "",
        photoFileId: null,
      }),
    )
    const forPetr = await asAlice(() => actions.forPerson.handler({ personId: alicePerson }))
    expect(forPetr.open.length).toBeGreaterThanOrEqual(3)
    expect(forPetr.balances).toEqual([{ personId: alicePerson, name: `Petr ${marker}`, currency: "CZK", netMinor: 100000 }])
  })

  it("keeps an unknown name as typed", async () => {
    const typed = await asAlice(() =>
      actions.create.handler({ direction: "borrowed", what: "Ladder", amount: null, personId: null, name: "Marek", addToPeople: false, expectedOn: null, note: "", photoFileId: null }),
    )
    expect(typed).toMatchObject({ personId: null, name: "Marek" })
    // People is the site owner's module: for anyone else Add to People says so (the owner case is below).
    await expect(asAlice(() => actions.addPerson.handler({ id: typed.id }))).rejects.toThrow(/People isn't available/)
  })

  it("refuses Bob's person, a future day, a return before the start and a non-image photo", async () => {
    const base = { direction: "lent" as const, what: "x", amount: null, personId: null, name: "x", addToPeople: false, expectedOn: null, note: "", photoFileId: null }
    await expect(asAlice(() => actions.create.handler({ ...base, personId: bobPerson, name: undefined }))).rejects.toBeInstanceOf(LoanInputError)
    await expect(asAlice(() => actions.create.handler({ ...base, startedOn: "2999-01-01" }))).rejects.toBeInstanceOf(LoanInputError)
    await expect(asAlice(() => actions.create.handler({ ...base, startedOn: "2026-01-10", expectedOn: "2026-01-01" }))).rejects.toBeInstanceOf(LoanInputError)
    const pdf = await insertFile(alice, `doc-${marker}.pdf`, "application/pdf")
    await expect(asAlice(() => actions.create.handler({ ...base, photoFileId: pdf }))).rejects.toThrow(/picture/)
    await expect(asAlice(() => actions.create.handler({ ...base, photoFileId: bobPhoto }))).rejects.toThrow(/no longer exists/)
  })

  it("reads one line: who from People first, then what or the amount", async () => {
    const drill = await asAlice(() => actions.quickAdd.handler({ direction: "lent", text: `petr ${marker} cordless drill` }))
    expect(drill).toMatchObject({ personId: alicePerson, what: "cordless drill", amount: null })
    const money = await asAlice(() => actions.quickAdd.handler({ direction: "borrowed", text: "Anna 500 czk" }))
    expect(money).toMatchObject({ personId: null, name: "Anna", amount: { minor: 50000, currency: "CZK" } })
    await expect(asAlice(() => actions.quickAdd.handler({ direction: "lent", text: "drill" }))).rejects.toBeInstanceOf(LoanInputError)
  })

  it("Returned and Write off move it to the history; Reopen puts it back; snooze moves the reminder", async () => {
    const back = await asAlice(() => actions.returned.handler({ id: aliceLoan }))
    expect(back).toMatchObject({ status: "returned", state: { tone: "returned" } })
    const history = await asAlice(() => actions.list.handler({ view: "returned", limit: 100 }))
    expect(history.loans.map((l) => l.id)).toContain(aliceLoan)
    const lentOut = await asAlice(() => actions.list.handler({ view: "lent", limit: 100 }))
    expect(lentOut.loans.map((l) => l.id)).not.toContain(aliceLoan)
    await expect(asAlice(() => actions.snooze.handler({ id: aliceLoan, days: 7 }))).rejects.toBeInstanceOf(LoanInputError)

    expect((await asAlice(() => actions.reopen.handler({ id: aliceLoan }))).status).toBe("out")
    const snoozed = await asAlice(() => actions.snooze.handler({ id: aliceLoan, days: 7 }))
    const [row] = await admin`select (remind_on - current_date)::int as days from loans_loans where id = ${aliceLoan}`
    expect(row!.days).toBeGreaterThanOrEqual(6) // 7 days from the owner's today
    expect(snoozed.nextReminder).toBe(snoozed.remindOn)

    const off = await asAlice(() => actions.writeOff.handler({ id: aliceLoan }))
    expect(off.status).toBe("written_off")
    await asAlice(() => actions.reopen.handler({ id: aliceLoan }))
    await expect(asAlice(() => actions.returned.handler({ id: aliceLoan, on: "2999-01-01" }))).rejects.toBeInstanceOf(LoanInputError)
  })

  it("Bob can't see, close or delete Alice's entry", async () => {
    expect(await asBob(() => actions.get.handler({ id: aliceLoan }))).toBeNull()
    await expect(asBob(() => actions.returned.handler({ id: aliceLoan }))).rejects.toBeInstanceOf(LoanInputError)
    expect(await asBob(() => actions.delete.handler({ id: aliceLoan }))).toEqual({ deleted: 0 })
    expect((await asBob(() => actions.list.handler({ limit: 100 }))).loans).toEqual([])
  })
})

describe("as the site owner: Budget and osbot", () => {
  let owner = ""
  let createdOwner = false
  let late = ""
  let quiet = ""
  let money = ""
  let account = ""
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-loans-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    // Its reminder day was two days ago (whatever the owner's zone): due now, late.
    ;[{ id: late }] = await admin<{ id: string }[]>`
      insert into loans_loans (owner_id, direction, what, name, started_on, remind_on, reminders_from)
      values (${owner}, 'lent', ${`Drill ${marker}`}, 'Petr', current_date - 16, current_date - 2, current_date - 16) returning id`
    // Its reminder day passed before it was entered: never sent.
    ;[{ id: quiet }] = await admin<{ id: string }[]>`
      insert into loans_loans (owner_id, direction, what, name, started_on, remind_on, reminders_from)
      values (${owner}, 'borrowed', ${`Book ${marker}`}, 'Anna', current_date - 30, current_date - 2, current_date + 1) returning id`
    ;[{ id: money }] = await admin<{ id: string }[]>`
      insert into loans_loans (owner_id, direction, name, amount_minor, currency, started_on, remind_on)
      values (${owner}, 'lent', ${`Eva ${marker}`}, 4500, 'EUR', current_date - 3, current_date + 30) returning id`
    ;[{ id: account }] = await admin<{ id: string }[]>`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`EUR ${marker}`}, 'EUR') returning id`
  })

  afterAll(async () => {
    await admin`delete from budget_transactions where account_id = ${account}`
    await admin`delete from budget_accounts where id = ${account}`
    await admin`delete from loans_loans where owner_id = ${owner} and (what like ${`%${marker}%`} or name like ${`%${marker}%`})`
    await admin`delete from osbot_deliveries where kind = 'loan' and (key like ${`${late}:%`} or key like ${`${quiet}:%`})`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mine = (items: Record<string, any>[]) => items.filter((i) => i.id === late || i.id === quiet || i.id === money || i.id === aliceLoan)

  it("logs the money in Budget once, on an account in its currency, out when lent and in when paid back", async () => {
    const handover = await asOwner(() => actions.logInBudget.handler({ id: money, which: "handover" }))
    expect(handover.href).toMatch(/^\/app\/budget\/transactions\?month=\d{4}-\d{2}&edit=/)
    const [tx] = await admin`select account_id, amount_minor::int as amount, note, tags from budget_transactions where id = ${handover.id}`
    expect(tx).toMatchObject({ account_id: account, amount: -4500, note: `Lent to Eva ${marker}`, tags: ["loan"] })
    expect((await asOwner(() => actions.logInBudget.handler({ id: money, which: "handover" }))).id).toBe(handover.id)

    await expect(asOwner(() => actions.logInBudget.handler({ id: money, which: "return" }))).rejects.toThrow(/returned first/)
    await asOwner(() => actions.returned.handler({ id: money }))
    const back = await asOwner(() => actions.logInBudget.handler({ id: money, which: "return" }))
    const [repaid] = await admin`select amount_minor::int as amount from budget_transactions where id = ${back.id}`
    expect(repaid!.amount).toBe(4500)
    const detail = await asOwner(() => actions.get.handler({ id: money }))
    expect(detail?.budget).toEqual({ handover: expect.stringContaining(handover.id), return: expect.stringContaining(back.id) })

    // Deleted in Budget: no dead link, and it can be logged again.
    await admin`delete from budget_transactions where id = ${handover.id}`
    expect((await asOwner(() => actions.get.handler({ id: money })))?.budget.handover).toBeNull()
    const again = await asOwner(() => actions.logInBudget.handler({ id: money, which: "handover" }))
    expect(again.id).not.toBe(handover.id)
    expect((await asOwner(() => actions.get.handler({ id: money })))?.budget.handover).toContain(again.id)

    // A thing, not money: nothing to log.
    await expect(asOwner(() => actions.logInBudget.handler({ id: late, which: "handover" }))).rejects.toThrow(/Only money/)
  })

  it("adds an unknown name to People, at creation or later", async () => {
    const typed = await asOwner(() =>
      actions.create.handler({ direction: "borrowed", what: `Ladder ${marker}`, amount: null, personId: null, name: `Marek ${marker}`, addToPeople: false, expectedOn: null, note: "", photoFileId: null }),
    )
    expect(typed.personId).toBeNull()
    const added = await asOwner(() => actions.addPerson.handler({ id: typed.id }))
    const [person] = await admin`select owner_id, name from people_people where id = ${added.personId}`
    expect(person).toEqual({ owner_id: owner, name: `Marek ${marker}` })
    await expect(asOwner(() => actions.addPerson.handler({ id: typed.id }))).rejects.toBeInstanceOf(LoanInputError)

    const both = await asOwner(() =>
      actions.create.handler({ direction: "lent", what: `Tent ${marker}`, amount: null, personId: null, name: `Jana ${marker}`, addToPeople: true, expectedOn: null, note: "", photoFileId: null }),
    )
    expect(both.personId).toBeTruthy()
    expect(both.name).toBe(`Jana ${marker}`)
    // The People page shows it.
    expect((await asOwner(() => actions.forPerson.handler({ personId: both.personId! }))).open.map((l) => l.id)).toEqual([both.id])
    await admin`delete from people_people where id in (${added.personId}, ${both.personId})`
  })

  it("rejects unsigned requests", async () => {
    const response = await routes.loansRemindersDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/loans/reminders/due"))
    expect(response.status).toBe(401)
  })

  it("sends a missed reminder late, once, and never one older than the entry", async () => {
    const first = await call(routes.loansRemindersDueGET, "GET", "/api/internal/osbot/loans/reminders/due")
    expect(first.status).toBe(200)
    expect(first.json.reminderTime).toBe("10:00")
    const items = mine(first.json.items)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: late, direction: "lent", title: `Drill ${marker}`, name: "Petr", late: true, expectedLabel: null, balance: null })
    expect(items[0].daysOut).toBeGreaterThanOrEqual(15)
    expect(items[0].url).toMatch(new RegExp(`/app/loans/${late}$`))

    const ack = await call(routes.loansRemindersAckPOST, "POST", "/api/internal/osbot/loans/reminders/ack", { keys: [items[0].key] })
    expect(ack.json.acked).toBe(1)
    expect(mine((await call(routes.loansRemindersDueGET, "GET", "/api/internal/osbot/loans/reminders/due")).json.items)).toEqual([])

    // Alice's entry is invisible to the owner: not acked. A malformed key is refused.
    const remindOn = (await admin`select remind_on::text as d from loans_loans where id = ${aliceLoan}`)[0]!.d
    expect((await call(routes.loansRemindersAckPOST, "POST", "/api/internal/osbot/loans/reminders/ack", { keys: [`${aliceLoan}:${remindOn}`] })).json.acked).toBe(0)
    expect((await call(routes.loansRemindersAckPOST, "POST", "/api/internal/osbot/loans/reminders/ack", { keys: ["nope"] })).status).toBe(400)
  })

  it("⏰ 1 week from Telegram: one more card that day, once", async () => {
    const snooze = await call(routes.loansSnoozePOST, "POST", "/api/internal/osbot/loans/snooze", { id: late })
    expect(snooze.status).toBe(200)
    expect(snooze.json).toMatchObject({ id: late, title: `Drill ${marker}`, time: "10:00" })
    // Pretend the day has come (the bot was down, even).
    await admin`update loans_loans set remind_on = current_date - 1, reminders_from = current_date - 1 where id = ${late}`
    const [card] = mine((await call(routes.loansRemindersDueGET, "GET", "/api/internal/osbot/loans/reminders/due")).json.items)
    expect(card).toMatchObject({ id: late, late: true })
    await call(routes.loansRemindersAckPOST, "POST", "/api/internal/osbot/loans/reminders/ack", { keys: [card.key] })
    expect(mine((await call(routes.loansRemindersDueGET, "GET", "/api/internal/osbot/loans/reminders/due")).json.items)).toEqual([])
  })

  it("the weekly line counts what's out and overdue", async () => {
    const line = await asOwner(() => loansLine("Europe/Prague"))
    expect(line?.lent.count).toBeGreaterThanOrEqual(1)
    expect(line?.borrowed.count).toBeGreaterThanOrEqual(1)
  })

  it("✓ Returned from Telegram closes it; ↩ Undo reopens it", async () => {
    const done = await call(routes.loansReturnedPOST, "POST", "/api/internal/osbot/loans/returned", { id: late })
    expect(done.status).toBe(200)
    expect(done.json).toMatchObject({ id: late, title: `Drill ${marker}` })
    const [row] = await admin`select status, closed_on is not null as closed from loans_loans where id = ${late}`
    expect(row).toEqual({ status: "returned", closed: true })
    const undo = await call(routes.loansReopenPOST, "POST", "/api/internal/osbot/loans/reopen", { id: late })
    expect(undo.status).toBe(200)
    const [again] = await admin`select status, closed_on from loans_loans where id = ${late}`
    expect(again).toEqual({ status: "out", closed_on: null })
  })

  it("says when the entry is gone", async () => {
    const gone = await call(routes.loansReturnedPOST, "POST", "/api/internal/osbot/loans/returned", { id: aliceLoan })
    expect(gone.status).toBe(404)
    expect(gone.json.error).toBe("gone")
    expect((await call(routes.loansSnoozePOST, "POST", "/api/internal/osbot/loans/snooze", { id: "nope" })).status).toBe(400)
  })

  it("🤝 Lent in Save this to…: a transcript becomes an entry, and Undo deletes it", async () => {
    const result = await asOwner(() => capture({ kind: "lent", text: `дал Пете ${marker}` }))
    expect(result).toMatchObject({ kind: "lent", duplicate: false })
    const [row] = await admin`select direction, name, what, owner_id from loans_loans where id = ${result.id}`
    expect(row).toMatchObject({ direction: "lent", owner_id: owner })
    await asOwner(() => undoCapture({ kind: "lent", id: result.id }))
    const [gone] = await admin`select count(*)::int as n from loans_loans where id = ${result.id}`
    expect(gone!.n).toBe(0)
  })
})
