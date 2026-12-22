// Price watch: RLS on prices_watches and prices_points (and the gift idea a
// watch may belong to), the module actions with the page check faked (no
// network: the fetch and parser have their own tests), the People gift idea
// whose price follows its watch, and the osbot endpoints
// (/api/internal/osbot/prices/*) end to end: the background run, an alert
// card going out once per new price, ⏸ Stop / ▶ Resume. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"
import type { PageCheck } from "@/modules/prices/fetch"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

// The shop's page, per URL: what the next check reads. Unknown pages block us.
const pages = vi.hoisted(() => new Map<string, unknown>())
const checked = vi.hoisted(() => [] as string[])
vi.mock("@/modules/prices/fetch", () => ({
  checkPage: vi.fn(async (url: string) => {
    checked.push(url)
    return pages.get(url) ?? { outcome: { kind: "blocked" }, product: null, finalUrl: null, detail: "status 403" }
  }),
}))

const SECRET = ["prices", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/prices/osbot-routes")
const { actions, PricesInputError } = await import("@/modules/prices/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-prices-alice-${run}`
const bob = `test-prices-bob-${run}`
const shop = (name: string, path = "p") => `https://www.${name}-${run}.cz/${path}`

function page(price: number | null, availability = "in_stock", title = "Sony WH-1000XM6"): PageCheck {
  return {
    outcome: price === null ? { kind: "no-price" } : { kind: "ok" },
    product: {
      title,
      imageUrl: "https://cdn.example/sony.jpg",
      siteName: "",
      priceMinor: price,
      currency: price === null ? null : "CZK",
      availability: availability as "in_stock",
      source: price === null ? null : "json-ld",
    },
    finalUrl: null,
    detail: "",
  }
}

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

/** Makes the last check old enough that Check now fetches again. */
const age = (id: string) => admin`update prices_watches set checked_at = now() - interval '1 hour' where id = ${id}`

let aliceWatch = ""
let bobWatch = ""
let bobGift = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceWatch }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into prices_watches (url, title) values (${shop("alza", "a")}, 'Headphones') returning id`)
  ;[{ id: bobWatch }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into prices_watches (url) values (${shop("alza", "b")}) returning id`)
  const [person] = await as(bob, (sql) => sql<{ id: string }[]>`insert into people_people (name) values ('Bob''s mum') returning id`)
  ;[{ id: bobGift }] = await as(bob, (sql) => sql<{ id: string }[]>`
    insert into people_gifts (person_id, idea, url) values (${person!.id}, 'Scarf', ${shop("mall")}) returning id`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("prices RLS", () => {
  it("creates a pending watch for the viewer with the defaults", async () => {
    const [row] = await admin`select owner_id, status, alert_mode, active, failures from prices_watches where id = ${aliceWatch}`
    expect(row).toEqual({ owner_id: alice, status: "pending", alert_mode: "drop", active: true, failures: 0 })
  })

  it("hides one user's watches and history from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into prices_points (watch_id, price_minor, currency) values (${aliceWatch}, 899000, 'CZK')`)
    expect(await as(bob, (sql) => sql`select id from prices_watches where id = ${aliceWatch}`)).toHaveLength(0)
    expect(await as(bob, (sql) => sql`select id from prices_points where watch_id = ${aliceWatch}`)).toHaveLength(0)
    expect(await as(null, (sql) => sql`select id from prices_watches`)).toHaveLength(0)
    expect(await as(alice, (sql) => sql`select id from prices_points where watch_id = ${aliceWatch}`)).toHaveLength(1)
  })

  it("never lets anyone else change, delete or add history to the owner's watch", async () => {
    expect(await as(bob, (sql) => sql`update prices_watches set active = false where id = ${aliceWatch} returning id`)).toHaveLength(0)
    expect(await as(bob, (sql) => sql`delete from prices_watches where id = ${aliceWatch} returning id`)).toHaveLength(0)
    expect(await pgError(as(bob, (sql) => sql`insert into prices_points (watch_id, price_minor, currency) values (${aliceWatch}, 1, 'CZK')`))).toBe("23503")
    expect(await pgError(as(bob, (sql) => sql`insert into prices_watches (owner_id, url) values (${alice}, ${shop("x")})`))).toBe("42501")
  })

  it("refuses someone else's gift idea, even by a guessed id", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into prices_watches (url, gift_id) values (${shop("y")}, ${bobGift})`))).toBe("42501")
    expect(await pgError(as(alice, (sql) => sql`update prices_watches set gift_id = ${bobGift} where id = ${aliceWatch}`))).toBe("42501")
  })

  it("keeps one watch per page and checks prices, currencies and reasons", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into prices_watches (url) values (${shop("alza", "a")})`))).toBe("23505")
    // Bob may watch the same page as Alice.
    expect(await as(bob, (sql) => sql`insert into prices_watches (url) values (${shop("alza", "a")}) returning id`)).toHaveLength(1)
    expect(await pgError(as(alice, (sql) => sql`update prices_watches set price_minor = -1, currency = 'CZK' where id = ${aliceWatch}`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`update prices_watches set alert_mode = 'cheaper' where id = ${aliceWatch}`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`update prices_watches set alert_reason = 'drop' where id = ${aliceWatch}`))).toBe("23514")
    expect(await pgError(as(alice, (sql) => sql`update prices_watches set status = 'unavailable' where id = ${aliceWatch}`))).toBe("23514")
  })

  it("deleting a watch deletes its history", async () => {
    const [{ id }] = await as(alice, (sql) => sql<{ id: string }[]>`insert into prices_watches (url) values (${shop("gone")}) returning id`)
    await as(alice, (sql) => sql`insert into prices_points (watch_id, price_minor, currency) values (${id}, 100, 'EUR')`)
    await as(alice, (sql) => sql`delete from prices_watches where id = ${id}`)
    expect(await admin`select id from prices_points where watch_id = ${id}`).toHaveLength(0)
  })

  it("accepts the 'price' kind in osbot_deliveries", async () => {
    await as(alice, (sql) => sql`insert into osbot_deliveries (kind, key) values ('price', ${`${aliceWatch}:${aliceWatch}`})`)
    const [row] = await admin`select count(*)::int as n from osbot_deliveries where owner_id = ${alice} and kind = 'price'`
    expect(row!.n).toBe(1)
  })
})

describe("prices actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)

  it("adds a watch, reads the price right away and keeps a first history point", async () => {
    const url = shop("czc", "sony?utm_source=newsletter#reviews")
    pages.set(shop("czc", "sony"), page(899000))
    const { watch, duplicate } = await asAlice(() => actions.create.handler({ url, alertMode: "drop", targetMinor: null }))
    expect(duplicate).toBe(false)
    expect(watch).toMatchObject({
      url: shop("czc", "sony"),
      title: "Sony WH-1000XM6",
      status: "ok",
      priceLabel: "8 990 Kč",
      availability: "in_stock",
      lowestLabel: "8 990 Kč",
      changePercent: 0,
      imageUrl: "https://cdn.example/sony.jpg",
    })
    expect(watch.points).toHaveLength(1)
    expect(new Date(watch.nextCheckAt).getTime() - Date.now()).toBeGreaterThan(5 * 3_600_000)

    // The same page again (any tracking) is the same watch, not fetched again so soon.
    checked.length = 0
    const again = await asAlice(() => actions.create.handler({ url: shop("czc", "sony?gclid=1"), alertMode: "drop", targetMinor: null }))
    expect(again).toMatchObject({ duplicate: true, watch: { id: watch.id } })
    expect(checked).toEqual([])
  })

  it("a drop adds a point and a pending alert; the same price again adds nothing", async () => {
    const { watches } = await asAlice(() => actions.list.handler({ query: "Sony", includeStopped: true, limit: 10 }))
    const id = watches[0]!.id
    await age(id)
    pages.set(shop("czc", "sony"), page(799000))
    const dropped = await asAlice(() => actions.check.handler({ id }))
    expect(dropped).toMatchObject({ priceLabel: "7 990 Kč", lowestLabel: "7 990 Kč", changePercent: -11.1 })
    expect(dropped.points.map((p) => p.minor)).toEqual([899000, 799000])
    const [row] = await admin`select alert_reason, alert_point_id from prices_watches where id = ${id}`
    expect(row!.alert_reason).toBe("drop")
    expect(row!.alert_point_id).toBe(dropped.points[1]!.id)

    await age(id)
    const same = await asAlice(() => actions.check.handler({ id }))
    expect(same.points).toHaveLength(2)
  })

  it("a page that blocks us or has no price says so, and keeps the link", async () => {
    const blocked = await asAlice(() => actions.create.handler({ url: shop("datart"), alertMode: "drop", targetMinor: null }))
    expect(blocked.watch).toMatchObject({ status: "unavailable", reason: "blocked", reasonLabel: "The shop blocks automated requests.", price: null })
    expect(new Date(blocked.watch.nextCheckAt).getTime() - Date.now()).toBeGreaterThan(70 * 3_600_000)

    pages.set(shop("ikea"), page(null, "unknown", "BILLY"))
    const noPrice = await asAlice(() => actions.create.handler({ url: shop("ikea"), alertMode: "stock", targetMinor: null }))
    expect(noPrice.watch).toMatchObject({ status: "unavailable", reason: "no-price", title: "BILLY" })
  })

  it("target alerts need a target; settings, Stop and Resume change the watch", async () => {
    await expect(asAlice(() => actions.create.handler({ url: shop("notino"), alertMode: "target", targetMinor: null }))).rejects.toBeInstanceOf(
      PricesInputError,
    )
    const { watches } = await asAlice(() => actions.list.handler({ query: "Sony", includeStopped: true, limit: 10 }))
    const id = watches[0]!.id
    const updated = await asAlice(() => actions.update.handler({ id, alertMode: "target", targetMinor: 750000 }))
    expect(updated).toMatchObject({ alertMode: "target", targetLabel: "7 500 Kč" })
    expect(await asAlice(() => actions.stop.handler({ id }))).toMatchObject({ active: false })
    expect(await asAlice(() => actions.resume.handler({ id }))).toMatchObject({ active: true })
  })

  it("never shows, checks or stops Bob's watch", async () => {
    const { watches } = await asAlice(() => actions.list.handler({ includeStopped: true, limit: 200 }))
    expect(watches.map((w) => w.id)).not.toContain(bobWatch)
    await expect(asAlice(() => actions.check.handler({ id: bobWatch }))).rejects.toBeInstanceOf(PricesInputError)
    await expect(asAlice(() => actions.stop.handler({ id: bobWatch }))).rejects.toBeInstanceOf(PricesInputError)
    expect(await asAlice(() => actions.giftWatches.handler({ giftIds: [bobGift] }))).toEqual([])
  })
})

describe("as the site owner: gift ideas and osbot", () => {
  let owner = ""
  let createdOwner = false
  let person = ""
  let gift = ""
  let watch = ""
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-prices-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    ;[{ id: person }] = await admin<{ id: string }[]>`
      insert into people_people (owner_id, name) values (${owner}, ${`Mum ${run}`}) returning id`
    ;[{ id: gift }] = await admin<{ id: string }[]>`
      insert into people_gifts (owner_id, person_id, idea, url, price_minor, currency)
      values (${owner}, ${person}, 'Headphones', ${shop("alza", "gift")}, 999900, 'CZK') returning id`
  })

  afterAll(async () => {
    await admin`delete from osbot_deliveries where kind = 'price' and key like ${`${watch}:%`}`
    await admin`delete from prices_watches where owner_id = ${owner} and url like ${`%-${run}.cz/%`}`
    await admin`delete from people_people where id = ${person}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  it("rejects unsigned requests", async () => {
    const response = await routes.pricesAlertsDueGET(new Request("http://127.0.0.1:3303/api/internal/osbot/prices/alerts/due"))
    expect(response.status).toBe(401)
  })

  it("watches a gift idea's link; the idea's price follows the watch", async () => {
    pages.set(shop("alza", "gift"), page(899000))
    const { watch: added } = await asOwner(() => actions.watchGift.handler({ giftId: gift, url: shop("alza", "gift") }))
    watch = added.id
    expect(added).toMatchObject({ giftId: gift, status: "ok", priceLabel: "8 990 Kč" })
    const [row] = await admin`select price_minor, currency from people_gifts where id = ${gift}`
    expect(row).toEqual({ price_minor: 899000, currency: "CZK" })
    const [state] = await asOwner(() => actions.giftWatches.handler({ giftIds: [gift] }))
    expect(state).toMatchObject({ giftId: gift, watchId: watch, active: true, status: "ok", priceLabel: "8 990 Kč", href: `/app/prices/${watch}` })
  })

  it("the background run checks what is due, then osbot sends the drop card once", async () => {
    await admin`update prices_watches set next_check_at = now() - interval '1 minute' where id = ${watch}`
    pages.set(shop("alza", "gift"), page(799000))
    const runResult = await call(routes.pricesCheckPOST, "POST", "/api/internal/osbot/prices/check", {})
    expect(runResult.status).toBe(200)
    expect(runResult.json.checked).toBeGreaterThanOrEqual(1)
    const [row] = await admin`select price_minor from people_gifts where id = ${gift}`
    expect(row!.price_minor).toBe(799000)

    const due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    const card = due.json.items.find((i: { id: string }) => i.id === watch)
    expect(card).toMatchObject({
      reason: "drop",
      title: "Sony WH-1000XM6",
      priceLabel: "7 990 Kč",
      deltaLabel: "−1 000",
      lowest: true,
      url: shop("alza", "gift"),
      appUrl: `${process.env.BETTER_AUTH_URL!.replace(/\/+$/, "")}/app/prices/${watch}`,
    })
    const ack = await call(routes.pricesAlertsAckPOST, "POST", "/api/internal/osbot/prices/alerts/ack", { keys: [card.key] })
    expect(ack.json.acked).toBe(1)
    const again = await call(routes.pricesAlertsAckPOST, "POST", "/api/internal/osbot/prices/alerts/ack", { keys: [card.key] })
    expect(again.json.acked).toBe(0)
    const after = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(after.json.items.map((i: { id: string }) => i.id)).not.toContain(watch)
  })

  it("a price going up is no card; back down to the same price is a new one", async () => {
    await age(watch)
    pages.set(shop("alza", "gift"), page(849000))
    await asOwner(() => actions.check.handler({ id: watch }))
    let due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(due.json.items.map((i: { id: string }) => i.id)).not.toContain(watch)
    await age(watch)
    pages.set(shop("alza", "gift"), page(799000))
    await asOwner(() => actions.check.handler({ id: watch }))
    due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(due.json.items.find((i: { id: string }) => i.id === watch)).toMatchObject({ deltaLabel: "−500", lowest: true })
  })

  it("⏸ Stop watching from Telegram stops alerts; ▶ Resume brings them back", async () => {
    const stopped = await call(routes.pricesStopPOST, "POST", "/api/internal/osbot/prices/stop", { id: watch })
    expect(stopped.json).toMatchObject({ id: watch, active: false, url: shop("alza", "gift") })
    let due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(due.json.items.map((i: { id: string }) => i.id)).not.toContain(watch)
    const resumed = await call(routes.pricesResumePOST, "POST", "/api/internal/osbot/prices/resume", { id: watch })
    expect(resumed.json.active).toBe(true)
    // The card that hadn't gone out before Stop doesn't come back as news…
    due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(due.json.items.map((i: { id: string }) => i.id)).not.toContain(watch)
    // …the next drop does.
    await age(watch)
    pages.set(shop("alza", "gift"), page(749000))
    await asOwner(() => actions.check.handler({ id: watch }))
    due = await call(routes.pricesAlertsDueGET, "GET", "/api/internal/osbot/prices/alerts/due")
    expect(due.json.items.find((i: { id: string }) => i.id === watch)).toMatchObject({ priceLabel: "7 490 Kč" })
  })

  it("a gift idea whose link changed watches the new link; the old watch is kept, stopped", async () => {
    await asOwner(() => actions.unwatchGift.handler({ giftId: gift }))
    const moved = shop("alza", "gift-moved")
    await admin`update people_gifts set url = ${moved} where id = ${gift}`
    pages.set(moved, page(659000))
    const { watch: added } = await asOwner(() => actions.watchGift.handler({ giftId: gift, url: moved }))
    expect(added).toMatchObject({ giftId: gift, active: true, url: moved, priceLabel: "6 590 Kč" })
    const [old] = await admin`select gift_id, active from prices_watches where id = ${watch}`
    expect(old).toEqual({ gift_id: null, active: false })
    const states = await asOwner(() => actions.giftWatches.handler({ giftIds: [gift] }))
    expect(states.map((s) => s.watchId)).toEqual([added.id])
    watch = added.id
  })

  it("unwatching a gift idea stops its watch; deleting the idea deletes it", async () => {
    await asOwner(() => actions.unwatchGift.handler({ giftId: gift }))
    const [state] = await asOwner(() => actions.giftWatches.handler({ giftIds: [gift] }))
    expect(state!.active).toBe(false)
    await admin`delete from people_gifts where id = ${gift}`
    expect(await admin`select id from prices_watches where id = ${watch}`).toHaveLength(0)
  })

  it("says when the watch is gone", async () => {
    const gone = await call(routes.pricesStopPOST, "POST", "/api/internal/osbot/prices/stop", { id: bobWatch })
    expect(gone.status).toBe(404)
    expect(gone.json.error).toBe("gone")
    const bad = await call(routes.pricesAlertsAckPOST, "POST", "/api/internal/osbot/prices/alerts/ack", { keys: ["nope"] })
    expect(bad.status).toBe(400)
  })
})
