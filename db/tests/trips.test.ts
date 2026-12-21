// Trips: RLS on the trips tables (own rows only; links to someone else's file,
// folder, calendar event or document refused even by a guessed id), the module
// actions (the Calendar event a trip owns, the per-trip Files folder, the
// documents check, packing templates, the budget by tag, today's plan) and the
// osbot endpoints (/api/internal/osbot/trips/*): the evening-before card going
// out once. No network: the trips here have no destinations (no forecast) and
// spend in the base currency only (no ČNB rates). `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = `trips-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/trips/osbot-routes")
const { actions, tripBudget, tripFolder, TripInputError } = await import("@/modules/trips/actions")
const calendar = await import("@/modules/calendar/actions")
const { EventInputError } = await import("@/modules/calendar/schema")
const { actAs, loadViewer } = await import("@/core/auth")
const { addDaysIso, ownerClock } = await import("@/modules/trips/lib/dates")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-trips-alice-${run}`
const bob = `test-trips-bob-${run}`
const marker = `trip-${run}`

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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyAction = { input: { parse: (v: unknown) => any }; handler: (input: any) => Promise<any> }
/** Runs an action the way MCP and the server actions do: input parsed (defaults filled), then the handler. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const runAction = (action: AnyAction, input: unknown): Promise<any> => action.handler(action.input.parse(input))

async function insertFile(owner: string, name: string, mime = "application/pdf") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

let aliceTrip = ""
let bobTrip = ""
let aliceFile = ""
let bobFile = ""
let bobFolder = ""
let bobEvent = ""
let bobDoc = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceTrip }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into trips_trips (name, starts_on, ends_on, budget_tag) values (${`Rome ${marker}`}, '2030-05-01', '2030-05-05', ${`rome-${run}`}) returning id`)
  ;[{ id: bobTrip }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into trips_trips (name, starts_on, ends_on, budget_tag) values (${`Oslo ${marker}`}, '2030-06-01', '2030-06-03', ${`oslo-${run}`}) returning id`)
  aliceFile = await insertFile(alice, `ticket-${marker}.pdf`)
  bobFile = await insertFile(bob, `bob-${marker}.pdf`)
  ;[{ id: bobFolder }] = await as(bob, (sql) => sql<{ id: string }[]>`insert into files_folders (name) values (${`Bob ${marker}`}) returning id`)
  ;[{ id: bobEvent }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into calendar_events (title, start_at, end_at, all_day) values (${`Bob ${marker}`}, '2030-06-01', '2030-06-04', true) returning id`)
  ;[{ id: bobDoc }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into documents_documents (name, kind, expires_on) values (${`Bob passport ${marker}`}, 'passport', '2031-01-01') returning id`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("trips RLS", () => {
  it("hides one user's trips and everything on them from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into trips_items (trip_id, title, day) values (${aliceTrip}, 'Colosseum', '2030-05-02')`)
    await as(alice, (sql) => sql`insert into trips_packing (trip_id, text) values (${aliceTrip}, 'Hat')`)
    await as(alice, (sql) => sql`insert into trips_files (trip_id, file_id) values (${aliceTrip}, ${aliceFile})`)
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from trips_trips where owner_id = ${alice}) as trips,
             (select count(*)::int from trips_items where owner_id = ${alice}) as items,
             (select count(*)::int from trips_packing where owner_id = ${alice}) as packing,
             (select count(*)::int from trips_files where owner_id = ${alice}) as files`)
    expect(bobSees[0]).toEqual({ trips: 0, items: 0, packing: 0, files: 0 })
    const anon = await as(null, (sql) => sql`
      select (select count(*)::int from trips_trips) + (select count(*)::int from trips_items)
           + (select count(*)::int from trips_packing) + (select count(*)::int from trips_packing_templates) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's trip", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update trips_trips set name = 'x' where id = ${aliceTrip}`).count,
      deleted: (await sql`delete from trips_trips where id = ${aliceTrip}`).count,
      items: (await sql`delete from trips_items where trip_id = ${aliceTrip}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0, items: 0 })
    expect(await pgError(as(bob, (sql) => sql`insert into trips_trips (owner_id, name, starts_on, ends_on, budget_tag) values (${alice}, 'x', '2030-01-01', '2030-01-02', 'x')`))).toBe("42501")
    // An item on Alice's trip: the (owner_id, trip_id) foreign key refuses it.
    expect(await pgError(as(bob, (sql) => sql`insert into trips_items (trip_id, title, day) values (${aliceTrip}, 'x', '2030-05-02')`))).toBe("23503")
  })

  it("refuses linking someone else's file, folder, calendar event or document, even by a guessed id", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into trips_files (trip_id, file_id) values (${aliceTrip}, ${bobFile})`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`insert into trips_documents (trip_id, document_id) values (${aliceTrip}, ${bobDoc})`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update trips_trips set cover_file_id = ${bobFile} where id = ${aliceTrip}`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update trips_trips set folder_id = ${bobFolder} where id = ${aliceTrip}`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update trips_trips set calendar_event_id = ${bobEvent} where id = ${aliceTrip}`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`insert into trips_files (trip_id, file_id) values (${bobTrip}, ${aliceFile})`))).toBe("23503")
    // Her own file as the cover is fine.
    await as(alice, (sql) => sql`update trips_trips set cover_file_id = ${aliceFile} where id = ${aliceTrip}`)
  })

  it("checks dates, tags and amounts", async () => {
    const insert = (fields: string) =>
      pgError(as(alice, (sql) => sql.unsafe(`insert into trips_trips (name, starts_on, ends_on, budget_tag ${fields})`)))
    expect(await insert(`) values ('x', '2030-05-05', '2030-05-01', 'x1'`)).toBe("23514")
    expect(await insert(`) values ('x', '2030-01-01', '2031-06-01', 'x2'`)).toBe("23514")
    expect(await insert(`) values ('x', '2030-01-01', '2030-01-02', 'two words'`)).toBe("23514")
    expect(await insert(`, planned_budget_minor) values ('x', '2030-01-01', '2030-01-02', 'x3', 100`)).toBe("23514")
    // A tag is unique per owner whatever the case; Bob can use Alice's.
    expect(await insert(`) values ('x', '2030-01-01', '2030-01-02', 'ROME-${run}'`)).toBe("23505")
    await as(bob, (sql) => sql`insert into trips_trips (name, starts_on, ends_on, budget_tag) values ('x', '2030-01-01', '2030-01-02', ${`rome-${run}`})`)
    // Letters beyond ASCII are letters.
    await as(alice, (sql) => sql`insert into trips_trips (name, starts_on, ends_on, budget_tag) values ('Plzeň', '2030-01-01', '2030-01-02', ${`plzeň-${run}`})`)
  })

  it("accepts the 'trip' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('trip', ${`${aliceTrip}:2030-05-01`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'trip'`
    expect(row!.n).toBe(1)
  })
})

describe("trips actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
  let passport = ""
  let insurance = ""

  beforeAll(async () => {
    ;[{ id: passport }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into documents_documents (name, kind, expires_on) values (${`Passport ${marker}`}, 'passport', '2031-02-01') returning id`)
    ;[{ id: insurance }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into documents_documents (name, kind, expires_on) values (${`Insurance ${marker}`}, 'insurance', '2031-12-01') returning id`)
  })

  it("creates a trip: a tag from the name, the passports to check, and its span in Calendar", async () => {
    const trip = await asAlice(() => runAction(actions.create, { name: `Lisbon ${marker}`, startsOn: "2030-10-01", endsOn: "2030-10-08" }))
    expect(trip).toMatchObject({ name: `Lisbon ${marker}`, status: "planned", statusSet: null, budgetTag: `lisbon-${marker}`, validityMonths: 6 })
    // The passport expires 4 months after the return: a warning; the insurance isn't picked.
    expect(trip.documents.documents.map((d: { id: string; tone: string }) => [d.id, d.tone])).toEqual([[passport, "warn"]])
    expect(trip.calendarEventId).toBeTruthy()

    const event = await asAlice(() => runAction(calendar.actions.get, { id: trip.calendarEventId }))
    expect(event).toMatchObject({ title: `Lisbon ${marker}`, allDay: true, category: "travel", trip: { id: trip.id, name: `Lisbon ${marker}` } })
    const [row] = await admin`select start_at, end_at from calendar_events where id = ${trip.calendarEventId}`
    expect([row!.start_at.toISOString(), row!.end_at.toISOString()]).toEqual(["2030-10-01T00:00:00.000Z", "2030-10-09T00:00:00.000Z"])

    // A second trip with the same name gets the next tag.
    const again = await asAlice(() => runAction(actions.create, { name: `Lisbon ${marker}`, startsOn: "2030-11-01", endsOn: "2030-11-02", inCalendar: false }))
    expect(again).toMatchObject({ budgetTag: `lisbon-${marker}-2`, calendarEventId: null })
    await asAlice(() => runAction(actions.delete, { id: again.id }))
  })

  it("keeps the Calendar event in step, and Calendar sends changes to the trip", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from trips_trips where name = ${`Lisbon ${marker}`} and owner_id = ${alice}`
    const moved = await asAlice(() => runAction(actions.update, { id, name: `Lisbon and Porto ${marker}`, startsOn: "2030-10-02", endsOn: "2030-10-10" }))
    const [row] = await admin`select title, start_at, end_at from calendar_events where id = ${moved.calendarEventId}`
    expect(row).toMatchObject({ title: `Lisbon and Porto ${marker}` })
    expect(row!.end_at.toISOString()).toBe("2030-10-11T00:00:00.000Z")

    await expect(
      asAlice(() =>
        runAction(calendar.actions.update, {
          id: moved.calendarEventId,
          title: "Mine now",
          allDay: true,
          startDate: "2030-10-02",
          endDate: "2030-10-03",
          timezone: "Europe/Prague",
        }),
      ),
    ).rejects.toBeInstanceOf(EventInputError)
    await expect(asAlice(() => runAction(calendar.actions.delete, { id: moved.calendarEventId }))).rejects.toThrow(/trip's/)

    // Out of Calendar and back.
    const off = await asAlice(() => runAction(actions.update, { id, inCalendar: false }))
    expect(off.calendarEventId).toBeNull()
    const [gone] = await admin`select count(*)::int as n from calendar_events where id = ${moved.calendarEventId}`
    expect(gone!.n).toBe(0)
    const on = await asAlice(() => runAction(actions.update, { id, inCalendar: true }))
    expect(on.calendarEventId).toBeTruthy()
  })

  it("plans day by day, links tickets, keeps a per-trip folder in Files", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from trips_trips where name = ${`Lisbon and Porto ${marker}`}`
    await asAlice(() =>
      runAction(actions.addItem, { tripId: id, kind: "transport", title: "Flight", day: "2030-10-02", startTime: "07:15", endTime: "10:00", bookingRef: "X7K2PQ" }),
    )
    await expect(asAlice(() => runAction(actions.addItem, { tripId: bobTrip, title: "x", day: "2030-06-01" }))).rejects.toBeInstanceOf(TripInputError)

    const folder = await asAlice(() => tripFolder(id))
    expect(await asAlice(() => tripFolder(id))).toBe(folder)
    const [path] = await admin`
      select f.name, p.name as parent from files_folders f join files_folders p on p.id = f.parent_id where f.id = ${folder}`
    expect(path).toEqual({ name: `Lisbon and Porto ${marker} 2030-10`, parent: "Trips" })

    const attached = await asAlice(() => runAction(actions.attachFiles, { id, fileIds: [aliceFile] }))
    expect(attached.map((f: { id: string }) => f.id)).toEqual([aliceFile])
    await expect(asAlice(() => runAction(actions.attachFiles, { id, fileIds: [bobFile] }))).rejects.toBeInstanceOf(TripInputError)

    const trip = await asAlice(() => runAction(actions.get, { id }))
    expect(trip.items).toMatchObject([{ title: "Flight", startTime: "07:15", endTime: "10:00", bookingRef: "X7K2PQ" }])
    expect(trip.folderId).toBe(folder)
  })

  it("checks the documents picked, with the months the owner sets", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from trips_trips where name = ${`Lisbon and Porto ${marker}`}`
    const checked = await asAlice(() => runAction(actions.setDocuments, { id, documentIds: [passport, insurance], validityMonths: 3 }))
    expect(checked).toMatchObject({ tone: "ok", months: 3, validUntil: "2031-01-10" })
    await expect(asAlice(() => runAction(actions.setDocuments, { id, documentIds: [bobDoc] }))).rejects.toBeInstanceOf(TripInputError)
  })

  it("packs from a template, without duplicates, ticks and saves the list as a template", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from trips_trips where name = ${`Lisbon and Porto ${marker}`}`
    await asAlice(() => runAction(actions.addPacking, { id, items: ["Sunscreen", "Adapter"] }))
    const applied = await asAlice(() => runAction(actions.applyTemplate, { id, template: "builtin:beach" }))
    expect(applied.added).toBe(13) // Beach has 14; Sunscreen was already there
    const trip = await asAlice(() => runAction(actions.get, { id }))
    const adapter = trip.packingItems.find((i: { text: string }) => i.text === "Adapter")
    await asAlice(() => runAction(actions.setPacked, { itemId: adapter.id, checked: true }))
    expect((await asAlice(() => runAction(actions.get, { id }))).packing).toMatchObject({ packed: 1, total: 15 })

    const saved = await asAlice(() => runAction(actions.saveTemplate, { id, name: `City ${marker}` }))
    const templates = await asAlice(() => runAction(actions.templates, {}))
    expect(templates.map((t: { name: string }) => t.name)).toEqual(["Weekend", "Beach", "Winter", `City ${marker}`])
    expect(templates.at(-1).items).toHaveLength(15)
    const bobTemplates = await actAs((await loadViewer(bob))!, () => runAction(actions.templates, {}))
    expect(bobTemplates.map((t: { name: string }) => t.name)).not.toContain(`City ${marker}`)

    await asAlice(() => runAction(actions.resetPacking, { id }))
    expect((await asAlice(() => runAction(actions.get, { id }))).packing.packed).toBe(0)
    await asAlice(() => runAction(actions.deleteTemplate, { templateId: saved.ref }))
  })

  it("sums what the trip's tag spent: refunds count, transfers and other tags don't", async () => {
    const [{ id }] = await admin<{ id: string }[]>`select id from trips_trips where name = ${`Lisbon and Porto ${marker}`}`
    const [{ budget_tag: tag }] = await admin<{ budget_tag: string }[]>`select budget_tag from trips_trips where id = ${id}`
    await asAlice(() => runAction(actions.update, { id, plannedBudgetMinor: 1_000_000 }))
    const [acc] = await admin`insert into budget_accounts (owner_id, name, currency) values (${alice}, ${`Bank ${marker}`}, 'CZK') returning id`
    const spend = (amount: number, tags: string[], transfer: string | null = null) => admin`
      insert into budget_transactions (owner_id, account_id, amount_minor, occurred_on, note, tags, transfer_id)
      values (${alice}, ${acc!.id}, ${amount}, '2030-10-03', ${`spent ${marker}`}, ${tags}, ${transfer})`
    await spend(-250_000, [tag.toUpperCase()])
    await spend(-50_000, [tag, "food"])
    await spend(20_000, [tag]) // a refund
    await spend(-999_900, ["other"])

    const budget = await asAlice(() => runAction(actions.budget, { id }))
    expect(budget).toMatchObject({ tag, currency: "CZK", plannedMinor: 1_000_000, plannedOriginal: null, spentMinor: 280_000, count: 3, unconverted: [] })
    expect(budget.recent).toHaveLength(3)
    // Bob's view of the same tag is empty.
    const bobs = await actAs((await loadViewer(bob))!, () => tripBudget({ budgetTag: tag, plannedBudgetMinor: null, plannedCurrency: null }, "2030-10-01"))
    expect(bobs).toMatchObject({ spentMinor: 0, count: 0 })
  })

  it("lists, refuses a taken tag, and deletes the trip with its event", async () => {
    const list = await asAlice(() => runAction(actions.list, { query: marker }))
    expect(list.map((t: { name: string }) => t.name)).toContain(`Lisbon and Porto ${marker}`)
    expect(list.map((t: { id: string }) => t.id)).not.toContain(bobTrip)
    const [{ id, calendar_event_id: eventId }] = await admin<{ id: string; calendar_event_id: string }[]>`
      select id, calendar_event_id from trips_trips where name = ${`Lisbon and Porto ${marker}`}`
    await expect(asAlice(() => runAction(actions.update, { id, budgetTag: `ROME-${run}` }))).rejects.toThrow(/already uses that budget tag/)
    expect(await asAlice(() => runAction(actions.delete, { id }))).toEqual({ deleted: 1 })
    const [left] = await admin`select count(*)::int as n from calendar_events where id = ${eventId}`
    expect(left!.n).toBe(0)
    expect(await asAlice(() => runAction(actions.get, { id: bobTrip }))).toBeNull()
  })
})

describe("osbot trips API and today's plan (as the site owner)", () => {
  let owner = ""
  let createdOwner = false
  let tripId = ""
  let startsOn = ""

  /** An instant when it's 19:00 or 20:00 for the owner. */
  function eveningFor(timezone: string) {
    const base = Date.UTC(2030, 2, 10)
    for (let h = 0; h < 48; h++) {
      const at = new Date(base + h * 3_600_000)
      if (ownerClock(timezone, at).time >= "19:00" && ownerClock(timezone, at).time < "21:00") return at
    }
    throw new Error("no evening")
  }

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-trips-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    const viewer = (await loadViewer(owner))!
    const evening = eveningFor(viewer.timezone)
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(evening)
    startsOn = addDaysIso(ownerClock(viewer.timezone, evening).today, 1)
    const trip = await actAs(viewer, () =>
      runAction(actions.create, { name: `Porto ${marker}`, startsOn, endsOn: addDaysIso(startsOn, 3), documentIds: [], inCalendar: false }),
    )
    tripId = trip.id
    await actAs(viewer, async () => {
      await runAction(actions.addPacking, { id: tripId, items: ["Passport", "Charger"] })
      await runAction(actions.addItem, { tripId, kind: "stay", title: "Hotel", day: startsOn, startTime: "15:00", endsOn: addDaysIso(startsOn, 2), endTime: "11:00" })
      await runAction(actions.addItem, { tripId, kind: "transport", title: "Train", day: startsOn, startTime: "08:05", address: "Hlavní nádraží" })
    })
  })

  afterAll(async () => {
    vi.useRealTimers()
    await admin`delete from trips_trips where id = ${tripId}`
    await admin`delete from osbot_deliveries where kind = 'trip' and key like ${`${tripId}:%`}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mine = (items: Record<string, any>[]) => items.filter((i) => i.id === tripId || i.id === bobTrip)

  it("rejects unsigned requests", async () => {
    const response = await routes.tripRemindersDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/trips/reminders/due"))
    expect(response.status).toBe(401)
  })

  it("sends the evening-before card once, with packing and the first thing on the plan", async () => {
    const first = await call(routes.tripRemindersDueGET, "GET", "/api/internal/osbot/trips/reminders/due")
    expect(first.status).toBe(200)
    expect(first.json.reminderTime).toBe("18:00")
    const items = mine(first.json.items)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: tripId,
      name: `Porto ${marker}`,
      startsOn,
      late: false,
      packing: { packed: 0, total: 2 },
      first: { emoji: "🚆", title: "Train", time: "08:05", address: "Hlavní nádraží" },
      documents: [],
      key: `${tripId}:${startsOn}`,
    })
    expect(items[0].url).toMatch(new RegExp(`/app/trips/${tripId}$`))

    const ack = await call(routes.tripRemindersAckPOST, "POST", "/api/internal/osbot/trips/reminders/ack", { keys: [items[0].key] })
    expect(ack.json.acked).toBe(1)
    const repeat = await call(routes.tripRemindersAckPOST, "POST", "/api/internal/osbot/trips/reminders/ack", { keys: [items[0].key] })
    expect(repeat.json.acked).toBe(0)
    const again = await call(routes.tripRemindersDueGET, "GET", "/api/internal/osbot/trips/reminders/due")
    expect(mine(again.json.items)).toEqual([])
  })

  it("never acks Bob's trips, and refuses malformed keys", async () => {
    const ack = await call(routes.tripRemindersAckPOST, "POST", "/api/internal/osbot/trips/reminders/ack", { keys: [`${bobTrip}:2030-06-01`] })
    expect(ack.json.acked).toBe(0)
    const bad = await call(routes.tripRemindersAckPOST, "POST", "/api/internal/osbot/trips/reminders/ack", { keys: ["nope"] })
    expect(bad.status).toBe(400)
  })

  it("gives today's plan during the trip, check-outs included", async () => {
    const viewer = (await loadViewer(owner))!
    expect(await actAs(viewer, () => runAction(actions.today, {}))).toBeNull()
    // Two days later, in the morning: day 3 of 4, the hotel's check-out.
    vi.setSystemTime(new Date(Date.now() + 3 * 86_400_000 - 10 * 3_600_000))
    const today = await actAs(viewer, () => runAction(actions.today, {}))
    expect(today).toMatchObject({ id: tripId, name: `Porto ${marker}`, dayLabel: "Day 3 of 4", items: [{ title: "Hotel", kind: "stay", time: "11:00", ending: true }] })
  })
})
