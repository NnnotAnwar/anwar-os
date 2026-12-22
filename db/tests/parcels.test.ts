// Parcels: RLS on parcels_parcels and parcels_events, the module actions
// (tracking a number, carrier detection, manual statuses) with Česká pošta's
// service answered from fixtures (no network), and the osbot endpoints
// (/api/internal/osbot/parcels/*) end to end: the background check, status
// cards going out once per status, ✓ Picked up and /parcels. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = ["parcels", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"
// Only the keyless carrier is tracked here: Packeta and DHL stay manual.
delete process.env.PACKETA_API_PASSWORD
delete process.env.DHL_API_KEY

// Česká pošta's answers, from the fixtures; any other host is a test failure.
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../src/modules/parcels/lib/fixtures/${name}`, import.meta.url), "utf8"))
const answers = new Map<string, unknown>()
const requested: string[] = []
const fakeFetch = vi.fn(async (input: string | URL | Request) => {
  const url = new URL(input instanceof Request ? input.url : String(input))
  if (url.hostname !== "b2c.cpost.cz") throw new Error(`unexpected request to ${url.hostname}`)
  const number = url.searchParams.get("idParcel") ?? ""
  requested.push(number)
  const body = answers.get(number) ?? [{ ...fixture("ceska-posta-not-found.json")[0], id: number }]
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })
})
vi.stubGlobal("fetch", fakeFetch)

const routes = await import("@/modules/parcels/osbot-routes")
const { actions, ParcelInputError } = await import("@/modules/parcels/actions")
const { createParcelInput } = await import("@/modules/parcels/schema")
// Module actions get their input parsed (MCP, REST, server actions); so do these calls.
const create = (input: Record<string, unknown>) => actions.create.handler(createParcelInput.parse(input))
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-parcels-alice-${run}`
const bob = `test-parcels-bob-${run}`
const marker = `pcl-${run}`.toUpperCase().replace(/-/g, "")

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

let aliceParcel = ""
let bobParcel = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceParcel }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into parcels_parcels (tracking_number, carrier, label) values (${`${marker}A1`}, 'ppl', 'Shoes') returning id`)
  ;[{ id: bobParcel }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into parcels_parcels (tracking_number, carrier) values (${`${marker}A1`}, 'ppl') returning id`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
  vi.unstubAllGlobals()
})

describe("parcels RLS", () => {
  it("creates a parcel for the viewer with the defaults", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, status, manual, pickup_point, pickup_until, failures, archived_at, next_check_at
      from parcels_parcels where id = ${aliceParcel}`)
    expect(row).toEqual({
      owner_id: alice,
      status: "pending",
      manual: false,
      pickup_point: "",
      pickup_until: null,
      failures: 0,
      archived_at: null,
      next_check_at: null,
    })
  })

  it("hides one user's parcels and history from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into parcels_events (parcel_id, source, day, text) values (${aliceParcel}, 'manual', '2026-12-20', 'Arrived')`)
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from parcels_parcels where owner_id = ${alice}) as parcels,
             (select count(*)::int from parcels_events where owner_id = ${alice}) as events`)
    expect(bobSees[0]).toEqual({ parcels: 0, events: 0 })
    const anon = await as(null, (sql) => sql`select (select count(*)::int from parcels_parcels) + (select count(*)::int from parcels_events) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change or delete the owner's rows", async () => {
    const result = await as(bob, async (sql) => ({
      renamed: (await sql`update parcels_parcels set label = 'x' where id = ${aliceParcel}`).count,
      deleted: (await sql`delete from parcels_parcels where id = ${aliceParcel}`).count,
      events: (await sql`delete from parcels_events where parcel_id = ${aliceParcel}`).count,
    }))
    expect(result).toEqual({ renamed: 0, deleted: 0, events: 0 })
    expect(await pgError(as(bob, (sql) => sql`insert into parcels_parcels (owner_id, tracking_number, carrier) values (${alice}, 'X12345', 'ppl')`))).toBe("42501")
    // Her event on Bob's parcel: the (owner_id, parcel_id) foreign key refuses it.
    expect(await pgError(as(alice, (sql) => sql`insert into parcels_events (parcel_id, source, day, text) values (${bobParcel}, 'manual', '2026-12-20', 'x')`))).toBe("23503")
  })

  it("keeps a number once per owner, and checks numbers, carriers, statuses and lengths", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into parcels_parcels (tracking_number, carrier) values (${`${marker}A1`}, 'dpd')`))).toBe("23505")
    const bad = (values: string) => pgError(as(alice, (sql) => sql.unsafe(`insert into parcels_parcels ${values}`)))
    expect(await bad(`(tracking_number, carrier) values ('z123 456', 'ppl')`)).toBe("23514")
    expect(await bad(`(tracking_number, carrier) values ('ABC', 'ppl')`)).toBe("23514")
    expect(await bad(`(tracking_number, carrier) values ('ABC12345', 'ups')`)).toBe("23514")
    expect(await bad(`(tracking_number, carrier, status) values ('ABC12345', 'ppl', 'lost')`)).toBe("23514")
    expect(await bad(`(tracking_number, carrier, label) values ('ABC12345', 'ppl', '${"x".repeat(81)}')`)).toBe("23514")
    expect(await bad(`(tracking_number, carrier, failures) values ('ABC12345', 'ppl', -1)`)).toBe("23514")
    const badEvent = (values: string) => pgError(as(alice, (sql) => sql.unsafe(`insert into parcels_events (parcel_id, source, day, text, time) values ${values}`)))
    expect(await badEvent(`('${aliceParcel}', 'manual', '2026-12-20', '', null)`)).toBe("23514")
    expect(await badEvent(`('${aliceParcel}', 'robot', '2026-12-20', 'x', null)`)).toBe("23514")
    expect(await badEvent(`('${aliceParcel}', 'carrier', '2026-12-20', 'x', '25:00')`)).toBe("23514")
  })

  it("deleting a parcel removes its history", async () => {
    const [{ id }] = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into parcels_parcels (tracking_number, carrier) values (${`${marker}GONE`}, 'gls') returning id`)
    await as(alice, (sql) => sql`insert into parcels_events (parcel_id, source, day, text) values (${id}, 'carrier', '2026-12-20', 'x')`)
    await as(alice, (sql) => sql`delete from parcels_parcels where id = ${id}`)
    const [left] = await admin`select count(*)::int as n from parcels_events where parcel_id = ${id}`
    expect(left!.n).toBe(0)
  })

  it("accepts the 'parcel' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('parcel', ${`${aliceParcel}:ready_for_pickup`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'parcel'`
    expect(row!.n).toBe(1)
  })
})

describe("as a registered user (not the owner)", () => {
  it("never asks a carrier: the module isn't theirs", async () => {
    const before = requested.length
    const viewer = (await loadViewer(alice))!
    const created = await actAs(viewer, () => create({ number: "DR1234567890C" })).catch((e) => e)
    // Either refused outright or saved without a check; never a carrier request.
    expect(requested.length).toBe(before)
    if (!(created instanceof Error)) {
      expect(created.parcel.source).toBeNull()
      await admin`delete from parcels_parcels where id = ${created.parcel.id}`
    }
  })
})

describe("as the site owner: tracking and osbot", () => {
  let owner = ""
  let createdOwner = false
  const ids: string[] = []
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-parcels-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    await admin`delete from parcels_parcels where owner_id = ${owner} and tracking_number in ('DR1234567890C', 'RR123456785CZ', 'Z1234567890')`
  })

  afterAll(async () => {
    if (ids.length) await admin`delete from osbot_deliveries where kind = 'parcel' and split_part(key, ':', 1) in ${admin(ids)}`
    await admin`delete from parcels_parcels where owner_id = ${owner} and tracking_number in ('DR1234567890C', 'RR123456785CZ', 'Z1234567890')`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  let ready = ""
  let posted = ""

  it("tracks a Česká pošta number at once: status, pickup point, deadline and history", async () => {
    answers.set("DR1234567890C", fixture("ceska-posta-ready.json"))
    const { parcel, duplicate } = await asOwner(() => create({ number: "DR1234567890C", label: "Headphones" }))
    ready = parcel.id
    ids.push(ready)
    expect(duplicate).toBe(false)
    expect(requested).toContain("DR1234567890C")
    expect(parcel).toMatchObject({
      carrier: "ceska_posta",
      title: "Headphones",
      status: "ready_for_pickup",
      statusLabel: "Ready for pickup",
      pickupUntil: "2026-12-28",
      auto: true,
      source: "Česká pošta's public tracking service",
      archivedAt: null,
    })
    expect(parcel.pickupPoint).not.toBe("")
    expect(parcel.trackUrl).toContain("DR1234567890C")
    expect(parcel.events.length).toBeGreaterThan(2)
    expect(parcel.events.some((ev) => ev.status === "ready_for_pickup")).toBe(true)
    expect(parcel.nextCheckAt).not.toBeNull()
  })

  it("adding the same number again returns it", async () => {
    const before = requested.length
    const again = await asOwner(() => create({ number: "dr 1234 5678 90c", label: "Other" }))
    expect(again).toMatchObject({ duplicate: true, parcel: { id: ready, label: "Headphones" } })
    expect(requested.length).toBe(before)
  })

  it("finds the number in a message; a carrier without an API is tracked by hand, with its link", async () => {
    const before = requested.length
    const { parcel } = await asOwner(() => actions.addFromText.handler({ text: "Z 123 4567 890 Sneakers" }))
    ids.push(parcel.id)
    expect(parcel).toMatchObject({ carrier: "packeta", label: "Sneakers", status: "pending", auto: false, source: null, nextCheckAt: null })
    expect(parcel.trackUrl).toBe("https://tracking.packeta.com/en/?id=Z1234567890")
    expect(parcel.manualReason).toBeTruthy()
    expect(requested.length).toBe(before)
    await expect(asOwner(() => actions.addFromText.handler({ text: "Buy milk" }))).rejects.toBeInstanceOf(ParcelInputError)

    // Arrived by hand: the owner saw it, so Telegram stays quiet about it.
    const arrived = await asOwner(() => actions.setStatus.handler({ id: parcel.id, status: "ready_for_pickup" }))
    expect(arrived).toMatchObject({ status: "ready_for_pickup", statusLabel: "Ready for pickup", manual: true })
    expect(arrived.events[0]).toMatchObject({ source: "manual", text: "Arrived" })
  })

  it("the initial status and the owner's own are never announced", async () => {
    const due = await call(routes.parcelsUpdatesDueGET, "GET", "/api/internal/osbot/parcels/updates/due")
    expect(due.status).toBe(200)
    expect(due.json.items.filter((i: { id: string }) => ids.includes(i.id))).toEqual([])
  })

  it("the background check finds a change and osbot announces it once", async () => {
    // Posted, the service doesn't know it yet: it stays waiting, with a note.
    const { parcel } = await asOwner(() => create({ number: "RR123456785CZ" }))
    posted = parcel.id
    ids.push(posted)
    expect(parcel).toMatchObject({ status: "pending", auto: true })
    expect(parcel.checkError).toMatch(/doesn't know this number/)

    // Days later the service says it's delivered; its next check is due.
    answers.set("RR123456785CZ", fixture("ceska-posta-delivered.json"))
    await admin`update parcels_parcels set next_check_at = now() - interval '1 minute' where id = ${posted}`
    const round = await call(routes.parcelsRefreshPOST, "POST", "/api/internal/osbot/parcels/refresh", {})
    expect(round.status).toBe(200)
    expect(round.json).toMatchObject({ checked: 1, changed: 1 })
    const [row] = await admin`select status, archived_at is not null as archived, next_check_at, failures, check_error from parcels_parcels where id = ${posted}`
    expect(row).toEqual({ status: "delivered", archived: true, next_check_at: null, failures: 0, check_error: "" })

    const due = await call(routes.parcelsUpdatesDueGET, "GET", "/api/internal/osbot/parcels/updates/due")
    const items = due.json.items.filter((i: { id: string }) => ids.includes(i.id))
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: posted, key: `${posted}:delivered`, status: "delivered", open: false })
    expect(items[0].title).toMatch(/^Česká pošta /)
    expect(items[0].url).toMatch(new RegExp(`/app/parcels/${posted}$`))

    const ack = await call(routes.parcelsUpdatesAckPOST, "POST", "/api/internal/osbot/parcels/updates/ack", { keys: [items[0].key] })
    expect(ack.json).toEqual({ acked: 1 })
    const again = await call(routes.parcelsUpdatesDueGET, "GET", "/api/internal/osbot/parcels/updates/due")
    expect(again.json.items.filter((i: { id: string }) => ids.includes(i.id))).toEqual([])
  })

  it("nothing is due: a round asks nobody", async () => {
    const before = requested.length
    const round = await call(routes.parcelsRefreshPOST, "POST", "/api/internal/osbot/parcels/refresh", {})
    expect(round.json).toMatchObject({ checked: 0 })
    expect(requested.length).toBe(before)
  })

  it("acks only well-formed keys", async () => {
    const bad = await call(routes.parcelsUpdatesAckPOST, "POST", "/api/internal/osbot/parcels/updates/ack", { keys: ["nope"] })
    expect(bad.status).toBe(400)
  })

  it("/parcels lists what's waiting first; ✓ Picked up archives it", async () => {
    const list = await call(routes.parcelsListGET, "GET", "/api/internal/osbot/parcels")
    const mine = list.json.items.filter((i: { id: string }) => ids.includes(i.id))
    // Both wait at a pickup point (one marked Arrived by hand); the delivered one is archived.
    expect(mine.map((i: { id: string }) => i.id).sort()).toEqual([ready, ids[1]].sort())
    expect(mine.find((i: { id: string }) => i.id === ready).line).toMatch(/^Ready for pickup at .+ · until /)
    expect(list.json.url).toMatch(/\/app\/parcels$/)

    const picked = await call(routes.parcelsPickedUpPOST, "POST", "/api/internal/osbot/parcels/picked-up", { id: ready })
    expect(picked.status).toBe(200)
    expect(picked.json).toMatchObject({ id: ready, status: "delivered", statusLabel: "Picked up", open: false })
    const [row] = await admin`select archived_at is not null as archived, next_check_at from parcels_parcels where id = ${ready}`
    expect(row).toEqual({ archived: true, next_check_at: null })
    // Not announced: the owner did it.
    const due = await call(routes.parcelsUpdatesDueGET, "GET", "/api/internal/osbot/parcels/updates/due")
    expect(due.json.items.filter((i: { id: string }) => i.id === ready)).toEqual([])

    const gone = await call(routes.parcelsPickedUpPOST, "POST", "/api/internal/osbot/parcels/picked-up", { id: crypto.randomUUID() })
    expect(gone.status).toBe(404)
    expect(gone.json.error).toBe("gone")
  })

  it("search finds parcels by label and number, archived ones too", async () => {
    const { search } = await import("@/modules/parcels/search")
    const byLabel = await asOwner(() => search("headph", 10))
    expect(byLabel.map((r) => r.id)).toContain(ready)
    const byNumber = await asOwner(() => search("Z 123 4567", 10))
    expect(byNumber.map((r) => r.id)).toContain(ids[1])
  })
})
