// Transport: RLS and checks on transport_stops, the module's actions (save,
// edit, move, remove, departures, the brief's line, Today's time window) and
// osbot's /bus endpoint (/api/internal/osbot/transport), with Golemio faked
// by the development fixture. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The handlers start with `await connection()`; outside Next it is stubbed.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const fake = vi.hoisted(() => ({ enabled: true, down: false, boards: [] as string[][] }))

// No network: the client answers from lib/fixture.ts (the shapes Golemio sends).
vi.mock("@/modules/transport/client", async () => {
  const { parseBoard } = await import("@/modules/transport/lib/board")
  const { fixtureBoard, fixtureStops } = await import("@/modules/transport/lib/fixture")
  const { groupStops, parseStopsPage, searchStops } = await import("@/modules/transport/lib/stops")
  const groups = groupStops(parseStopsPage(fixtureStops()))
  class TransportOffError extends Error {
    constructor() {
      super("Departures are off: add GOLEMIO_API_KEY on the server.")
    }
  }
  class GolemioError extends Error {
    constructor(readonly status: number) {
      super(`Golemio answered ${status}.`)
    }
  }
  const check = () => {
    if (!fake.enabled) throw new TransportOffError()
    if (fake.down) throw new Error("timeout")
  }
  return {
    TransportOffError,
    GolemioError,
    transportEnabled: () => fake.enabled,
    fetchBoard: vi.fn(async ({ stopIds, limit, minutesAfter }: { stopIds: string[]; limit: number; minutesAfter: number }) => {
      check()
      fake.boards.push([...stopIds])
      return parseBoard(fixtureBoard(stopIds, new Date(), { limit, minutesAfter }), new Date())
    }),
    findStops: vi.fn(async (query: string, limit = 8) => {
      check()
      return searchStops(groups, query, limit)
    }),
    stopOfPlatform: vi.fn(async (id: string) => {
      check()
      return groups.find((g) => g.platforms.some((p) => p.id === id)) ?? null
    }),
  }
})

const SECRET = ["transport", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/transport/osbot-routes")
const { actions, savedBoards, TransportInputError } = await import("@/modules/transport/actions")
const { TransportOffError } = await import("@/modules/transport/client")
const { fromMinutes, minuteOfDay } = await import("@/modules/transport/lib/departures")
const { MAX_STOPS, saveStopInput } = await import("@/modules/transport/schema")
type SaveStopInput = import("@/modules/transport/schema").SaveStopInput
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-transport-alice-${run}`
const bob = `test-transport-bob-${run}`
const marker = `tr-${run}`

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

const asUser = async <T>(id: string, fn: () => Promise<T>) => actAs((await loadViewer(id))!, fn)
const asAlice = <T>(fn: () => Promise<T>) => asUser(alice, fn)
/** Through the input schema, as MCP and the server actions call it: the defaults filled in. */
const saveStop = (input: SaveStopInput) => actions.saveStop.handler(saveStopInput.parse(input))

/** A window around now (or two hours from now) in the viewer's clock (Europe/Prague by default). */
function windowAround(offsetMinutes: number) {
  const m = minuteOfDay(new Date(), "Europe/Prague")
  return { showFrom: fromMinutes((m + offsetMinutes - 60 + 1440) % 1440), showUntil: fromMinutes((m + offsetMinutes + 60) % 1440) }
}

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("transport RLS and checks", () => {
  let bobStop = ""

  beforeAll(async () => {
    ;[{ id: bobStop }] = await as(bob, (sql) => sql<{ id: string }[]>`
      insert into transport_stops (name, stop_ids) values (${`Bob ${marker}`}, ${["U19Z1P"]}) returning id`)
  })

  it("creates a stop for the viewer with the defaults", async () => {
    const [row] = await as(bob, (sql) => sql`select owner_id, label, platforms, lines, show_from, show_until, position from transport_stops where id = ${bobStop}`)
    expect(row).toEqual({ owner_id: bob, label: "", platforms: [], lines: [], show_from: null, show_until: null, position: 0 })
  })

  it("hides one user's stops from another and from anonymous sessions", async () => {
    expect(await as(alice, (sql) => sql`select id from transport_stops where id = ${bobStop}`)).toHaveLength(0)
    expect(await as(null, (sql) => sql`select id from transport_stops`)).toHaveLength(0)
  })

  it("never lets anyone else write the owner's rows", async () => {
    expect(await pgError(as(alice, (sql) => sql`insert into transport_stops (owner_id, name, stop_ids) values (${bob}, 'x', ${["U1Z1P"]})`))).toBe("42501")
    const updated = await as(alice, (sql) => sql`update transport_stops set label = 'mine' where id = ${bobStop} returning id`)
    const deleted = await as(alice, (sql) => sql`delete from transport_stops where id = ${bobStop} returning id`)
    expect([updated.length, deleted.length]).toEqual([0, 0])
  })

  it("checks the platforms and the time window", async () => {
    const insert = (ids: string[], from: number | null, until: number | null) =>
      as(bob, (sql) => sql`insert into transport_stops (name, stop_ids, show_from, show_until) values ('x', ${ids}, ${from}, ${until})`)
    expect(await pgError(insert([], null, null))).toBe("23514")
    expect(await pgError(insert(["U1Z1P"], 360, null))).toBe("23514")
    expect(await pgError(insert(["U1Z1P"], 360, 360))).toBe("23514")
    expect(await pgError(insert(["U1Z1P"], 360, 1440))).toBe("23514")
    expect(await pgError(insert(["U1Z1P"], 1320, 120))).toBeNull()
  })
})

describe("transport actions", () => {
  let home = ""
  let anděl = ""

  it("saves stops in order, with a label, a lines filter and a window", async () => {
    const saved = await asAlice(() =>
      saveStop({
        name: "Malostranská",
        label: `Home → work ${marker}`,
        stopIds: ["U360Z1P"],
        platforms: ["A"],
        lines: ["22"],
        ...windowAround(0),
      }),
    )
    home = saved.id
    expect(saved).toMatchObject({ name: "Malostranská", stopIds: ["U360Z1P"], platforms: ["A"], lines: ["22"], position: 0 })
    expect(saved.showFrom).toMatch(/^\d\d:\d\d$/)
    const second = await asAlice(() => saveStop({ name: "Anděl", stopIds: ["U1040Z101P", "U1040Z102P", "U1040Z5P"], lines: ["b"], ...windowAround(180) }))
    anděl = second.id
    expect(second.position).toBe(1)
    expect(second.lines).toEqual(["B"])
  })

  it("refuses a window with one time, and lines that aren't lines", () => {
    expect(actions.saveStop.input.safeParse({ name: "x", stopIds: ["U1Z1P"], showFrom: "06:00" }).success).toBe(false)
    expect(actions.saveStop.input.safeParse({ name: "x", stopIds: ["U1Z1P"], lines: ["22; drop"] }).success).toBe(false)
    expect(actions.saveStop.input.safeParse({ name: "x", stopIds: ["U1Z1P/../"] }).success).toBe(false)
  })

  it("edits a stop, and not someone else's", async () => {
    const edited = await asAlice(() => saveStop({ id: anděl, name: "Anděl", stopIds: ["U1040Z101P", "U1040Z102P", "U1040Z5P"], lines: [], ...windowAround(180) }))
    expect(edited.lines).toEqual([])
    await expect(asUser(bob, () => saveStop({ id: home, name: "Hijack", stopIds: ["U1Z1P"] }))).rejects.toBeInstanceOf(TransportInputError)
  })

  it("shows every saved stop's board on the page, and only those in their window on Today", async () => {
    const page = await asAlice(() => savedBoards({ limit: 5 }))
    expect(page.enabled).toBe(true)
    expect(page.boards.map((b) => b.id)).toEqual([home, anděl])
    const homeBoard = page.boards[0]!
    expect(homeBoard.title).toBe(`Home → work ${marker}`)
    expect(homeBoard.subtitle).toBe("Malostranská · Platform A · 22 only")
    expect(homeBoard.departures.length).toBeGreaterThan(0)
    expect(new Set(homeBoard.departures.map((d) => d.line))).toEqual(new Set(["22"]))
    expect(homeBoard.notices).toHaveLength(1)
    const today = await asAlice(() => savedBoards({ today: true }))
    expect(today.boards.map((b) => b.id)).toEqual([home])
  })

  it("moves stops and removes them", async () => {
    const moved = await asAlice(() => actions.moveStop.handler({ id: anděl, direction: "up" }))
    expect(moved.map((s) => s.id)).toEqual([anděl, home])
    await asAlice(() => actions.moveStop.handler({ id: anděl, direction: "down" }))
    const extra = await asAlice(() => saveStop({ name: "Bílá Hora", stopIds: ["U19Z1P"] }))
    await asAlice(() => actions.removeStop.handler({ id: extra.id }))
    expect((await asAlice(() => actions.stops.handler({}))).map((s) => s.id)).toEqual([home, anděl])
    await expect(asAlice(() => actions.removeStop.handler({ id: extra.id }))).rejects.toBeInstanceOf(TransportInputError)
  })

  it(`keeps at most ${MAX_STOPS} stops`, async () => {
    const extra = await as(alice, (sql) => sql<{ id: string }[]>`
      insert into transport_stops (name, stop_ids, position)
      select 'Filler', array['U19Z1P'], 10 + g from generate_series(1, ${MAX_STOPS - 2}) g returning id`)
    await expect(asAlice(() => saveStop({ name: "One too many", stopIds: ["U19Z1P"] }))).rejects.toThrow(`Up to ${MAX_STOPS} stops`)
    await admin`delete from transport_stops where id in ${admin(extra.map((e) => e.id))}`
  })

  it("finds stops by name, any stop's departures, and what leaves from each platform", async () => {
    const found = await asAlice(() => actions.searchStops.handler({ query: "andel" }))
    expect(found[0]).toMatchObject({ name: "Anděl", zoneLabel: "Prague", platformsLabel: "Platforms 1, 2, E" })
    const [board] = await asAlice(() => actions.departures.handler({ query: "Bílá Hora", limit: 3 }))
    expect(board).toMatchObject({ id: null, title: "Bílá Hora" })
    expect(board!.departures).toHaveLength(3)
    const preview = await asAlice(() => actions.platforms.handler({ stopIds: ["U1040Z101P", "U1040Z5P"] }))
    expect(preview).toEqual([
      { id: "U1040Z101P", code: "1", lines: [{ line: "B", mode: "metro", night: false }], headsigns: ["Černý Most"] },
      { id: "U1040Z5P", code: "E", lines: [{ line: "58", mode: "trolleybus", night: false }, { line: "137", mode: "bus", night: false }], headsigns: expect.arrayContaining(["Palmovka", "Českomoravská"]) },
    ])
  })

  it("writes the brief's line from the stop in its window", async () => {
    const brief = await asAlice(() => actions.brief.handler({}))
    expect(brief?.title).toBe(`Home → work ${marker}`)
    expect(brief?.departures.length).toBe(3)
    expect(brief?.departures[0]).toMatchObject({ line: "22", emoji: "🚋" })
    expect(await asUser(bob, () => actions.brief.handler({}))).toMatchObject({ title: `Bob ${marker}` })
  })

  it("marks a board unavailable when Golemio is down, and says when departures are off", async () => {
    fake.down = true
    try {
      const [board] = await asAlice(() => actions.departures.handler({ id: home, limit: 5 }))
      expect(board).toMatchObject({ unavailable: true, departures: [], fetchedAt: null })
      expect(await asAlice(() => actions.brief.handler({}))).toBeNull()
    } finally {
      fake.down = false
    }
    fake.enabled = false
    try {
      await expect(asAlice(() => actions.departures.handler({ limit: 5 }))).rejects.toBeInstanceOf(TransportOffError)
      const off = await asAlice(() => savedBoards({ today: true }))
      expect(off).toMatchObject({ enabled: false, boards: [] })
      expect(off.stops).toHaveLength(2)
      expect(await asAlice(() => actions.brief.handler({}))).toBeNull()
    } finally {
      fake.enabled = true
    }
  })
})

describe("osbot /bus (GET transport)", () => {
  let owner = ""
  let createdOwner = false
  let stop = ""

  type Handler = (request: Request) => Promise<Response>
  async function get(path: string, handler: Handler = routes.transportGET) {
    const response = await handler(new Request(`http://127.0.0.1:3303${path}`, { method: "GET", headers: signedHeaders(SECRET, { method: "GET", path, body: "" }) }))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: response.status, json: (await response.json()) as Record<string, any> }
  }

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-transport-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
  })

  afterAll(async () => {
    await admin`delete from transport_stops where owner_id = ${owner} and label like ${`%${marker}%`}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  it("says how to start without saved stops", async () => {
    const [{ count }] = await admin<{ count: number }[]>`select count(*)::int from transport_stops where owner_id = ${owner}`
    if (count > 0) return // a dev database's real owner with stops of their own
    const res = await get("/api/internal/osbot/transport")
    expect(res).toMatchObject({ status: 200, json: { kind: "none", url: `${process.env.BETTER_AUTH_URL}/app/transport` } })
  })

  it("shows the saved stops' boards, with osbot's lines", async () => {
    ;[{ id: stop }] = await admin<{ id: string }[]>`
      insert into transport_stops (owner_id, name, label, stop_ids, platforms, position)
      values (${owner}, 'Malostranská', ${`Work ${marker}`}, ${["U360Z2P"]}, ${["B"]}, -1) returning id`
    const all = await get("/api/internal/osbot/transport")
    expect(all.status).toBe(200)
    expect(all.json.kind).toBe("boards")
    expect(all.json.time).toMatch(/^\d\d:\d\d$/)
    const mine = all.json.boards.find((b: { id: string }) => b.id === stop)
    expect(mine.title).toBe(`Work ${marker}`)
    expect(mine.departures[0].text).toMatch(/^(🚋|🚇) \w+ .+ · (now|\d+ min|\d\d:\d\d)( \([+−]\d+\))?$/)
    const one = await get(`/api/internal/osbot/transport?stop=${stop}`)
    expect(one.json).toMatchObject({ kind: "boards", view: "stop" })
    expect(one.json.boards).toHaveLength(1)
    expect(one.json.boards[0].departures.length).toBeLessThanOrEqual(6)
  })

  it("looks any stop up by name: one board when clear, buttons when not", async () => {
    const clear = await get(`/api/internal/osbot/transport?q=${encodeURIComponent("anděl")}`)
    expect(clear.json).toMatchObject({ kind: "boards", view: "lookup", boards: [{ title: "Anděl", platform: "U1040Z101P", id: null }] })
    const unclear = await get("/api/internal/osbot/transport?q=nadrazi")
    expect(unclear.json).toMatchObject({ kind: "matches", query: "nadrazi" })
    expect(unclear.json.matches.map((m: { platform: string }) => m.platform)).toEqual(["U2861Z1P", "U2862Z1P"])
    const picked = await get("/api/internal/osbot/transport?platform=U2862Z1P")
    expect(picked.json.boards[0]).toMatchObject({ title: "Nádraží", subtitle: "Zone 3" })
    expect((await get("/api/internal/osbot/transport?q=zzzz")).json).toMatchObject({ kind: "matches", matches: [] })
  })

  it("answers 404 for a stop that's gone, 400 for nonsense, 503 when off and 502 when Golemio is down", async () => {
    expect((await get(`/api/internal/osbot/transport?stop=${crypto.randomUUID()}`)).json).toMatchObject({ error: "gone" })
    expect((await get("/api/internal/osbot/transport?platform=..%2F")).status).toBe(400)
    fake.enabled = false
    try {
      expect(await get("/api/internal/osbot/transport")).toMatchObject({ status: 503, json: { error: "transport_disabled" } })
    } finally {
      fake.enabled = true
    }
    fake.down = true
    try {
      expect(await get("/api/internal/osbot/transport?q=andel")).toMatchObject({ status: 502, json: { error: "transport_unavailable" } })
      const boards = await get(`/api/internal/osbot/transport?stop=${stop}`)
      expect(boards.json.boards[0]).toMatchObject({ unavailable: true, departures: [] })
    } finally {
      fake.down = false
    }
  })
})
