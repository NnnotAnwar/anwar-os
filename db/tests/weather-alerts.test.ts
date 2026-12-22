// osbot's rain and air alerts: RLS and checks on weather_alert_settings, the
// settings actions, and /api/internal/osbot/weather/alerts/* as the site owner
// end to end (windows, quiet hours, a calendar event with a place, one alert
// per episode, air once a day, 🔕 Mute today), with Open-Meteo faked and the
// clock set to Tuesday 22 Dec 2026 in Prague. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { AirHour, Slot } from "@/modules/weather/lib/nowcast"
import { signedHeaders } from "@/modules/osbot/signature"

const fake = vi.hoisted(() => {
  // Date only; timers stay real for the database.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-22T15:20:00Z") })
  return { wet: {} as Record<string, number>, aqi: [] as number[], calls: { nowcast: 0, air: 0 } }
})

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

// The client caches with "use cache", which only exists inside Next: the
// parsed answers come from here. 15-minute slots on the day around now, wet
// where `fake.wet` says ("HH:MM" stamp → mm); the AQI by the hour from 00:00.
vi.mock("@/modules/weather/client", async () => {
  const { localOf, minutesOf } = await import("@/modules/weather/lib/alerts")
  return {
    nowcastAt: vi.fn(async () => {
      fake.calls.nowcast++
      const slots: Slot[] = []
      for (let m = minutesOf("2026-12-22T06:00"); m <= minutesOf("2026-12-22T23:45"); m += 15) {
        const time = localOf(m)
        const mm = fake.wet[time.slice(11)] ?? 0
        slots.push({ time, mm, rain: mm, snow: 0, code: mm ? 61 : 3, temp: 6.2 })
      }
      return { timezone: "Europe/Prague", fetchedAt: new Date().toISOString(), slots }
    }),
    airAt: vi.fn(async () => {
      fake.calls.air++
      const hours: AirHour[] = fake.aqi.map((aqi, h) => ({ time: `2026-12-22T${String(h).padStart(2, "0")}:00`, aqi }))
      return { timezone: "Europe/Prague", fetchedAt: new Date().toISOString(), hours }
    }),
    forecastAt: vi.fn(async () => null),
    searchPlaces: vi.fn(async () => []),
  }
})

const SECRET = ["weather", "test", randomBytes(24).toString("hex")].join("-")
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const routes = await import("@/modules/weather/osbot-routes")
const { actions } = await import("@/modules/weather/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-wxalert-alice-${run}`
const bob = `test-wxalert-bob-${run}`
const marker = `wx-${run}`
const P = "/api/internal/osbot/weather/alerts"

function sqlAs<T>(viewer: string | null, fn: (sql: postgres.TransactionSql) => Promise<T>) {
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

/** Sets the clock to `hhmm` Prague time on Tuesday 22 Dec 2026 (UTC+1). */
function at(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number)
  vi.setSystemTime(new Date(Date.UTC(2026, 11, 22, h! - 1, m!)))
}

const due = () => call(routes.weatherAlertsDueGET, "GET", `${P}/due`)

let owner = ""
let createdOwner = false
let ownerZone = ""
let savedSettings: Record<string, unknown> | undefined

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`insert into auth."user" (id, name, email, email_verified) values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) owner = row.id
  else {
    owner = `test-wxalert-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  ;[{ timezone: ownerZone }] = await admin<{ timezone: string }[]>`select timezone from auth."user" where id = ${owner}`
  await admin`update auth."user" set timezone = 'Europe/Prague' where id = ${owner}`
  ;[savedSettings] = await admin`select * from weather_alert_settings where owner_id = ${owner}`
  await admin`delete from weather_alert_settings where owner_id = ${owner}`
  await admin`delete from osbot_deliveries where owner_id = ${owner} and kind in ('rain', 'air') and key like '2026-12-22%'`
})

afterAll(async () => {
  await admin`delete from calendar_events where owner_id = ${owner} and title like ${`%${marker}%`}`
  await admin`delete from osbot_deliveries where owner_id = ${owner} and kind in ('rain', 'air') and key like '2026-12-22%'`
  await admin`delete from weather_alert_settings where owner_id = ${owner}`
  if (savedSettings) await admin`insert into weather_alert_settings ${admin(savedSettings)}`
  await admin`update auth."user" set timezone = ${ownerZone} where id = ${owner}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
  vi.useRealTimers()
})

describe("weather_alert_settings", () => {
  it("is on with the weekday windows without a row, and saves sorted windows", async () => {
    const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)
    expect(await asAlice(() => actions.alertSettings.handler({}))).toEqual({
      enabled: true,
      air: true,
      weekdays: [
        { from: "07:00", to: "09:30" },
        { from: "16:00", to: "20:00" },
      ],
      weekend: [],
      beforeEvents: true,
      mutedOn: null,
    })
    const input = actions.setAlertSettings.input.parse({
      enabled: true,
      air: false,
      weekdays: [
        { from: "17:00", to: "19:00" },
        { from: "06:30", to: "08:00" },
      ],
      weekend: [{ from: "10:00", to: "12:00" }],
      beforeEvents: false,
    })
    const saved = await asAlice(() => actions.setAlertSettings.handler(input))
    expect(saved.weekdays.map((w) => w.from)).toEqual(["06:30", "17:00"])
    expect(saved).toMatchObject({ air: false, beforeEvents: false, mutedOn: null })
    const [row] = await admin`select owner_id, weekend from weather_alert_settings where owner_id = ${alice}`
    expect(row).toEqual({ owner_id: alice, weekend: [{ from: "10:00", to: "12:00" }] })
  })

  it("keeps each row to its owner", async () => {
    expect((await sqlAs(bob, (sql) => sql`select count(*)::int as n from weather_alert_settings where owner_id = ${alice}`))[0]!.n).toBe(0)
    const result = await sqlAs(bob, async (sql) => ({
      edited: (await sql`update weather_alert_settings set enabled = false where owner_id = ${alice}`).count,
      deleted: (await sql`delete from weather_alert_settings where owner_id = ${alice}`).count,
    }))
    expect(result).toEqual({ edited: 0, deleted: 0 })
    expect(await pgError(sqlAs(bob, (sql) => sql`insert into weather_alert_settings (owner_id) values (${alice})`))).toBe("42501")
    expect((await sqlAs(null, (sql) => sql`select count(*)::int as n from weather_alert_settings`))[0]!.n).toBe(0)
  })

  it("refuses windows that aren't a short list", async () => {
    const bad = (sql: string) => pgError(sqlAs(bob, (tx) => tx.unsafe(sql)))
    expect(await bad(`insert into weather_alert_settings (weekdays) values ('{"from":"07:00"}')`)).toBe("23514")
    expect(await bad(`insert into weather_alert_settings (weekend) values ('[1,2,3,4]')`)).toBe("23514")
  })

  it("goes when the user goes", async () => {
    await admin`delete from auth."user" where id = ${alice}`
    expect((await admin`select count(*)::int as n from weather_alert_settings where owner_id = ${alice}`)[0]!.n).toBe(0)
    await admin`insert into auth."user" (id, name, email, email_verified) values (${alice}, ${alice}, ${`${alice}@test.local`}, true)`
  })
})

describe("osbot: weather/alerts/*", () => {
  it("sends a rain alert inside a window, once per episode, also when the start moves", async () => {
    at("16:20")
    fake.wet = { "17:00": 0.4, "17:15": 0.9, "17:30": 0.5, "17:45": 0.3 }
    const first = await due()
    expect(first.status).toBe(200)
    expect(first.json).toMatchObject({ today: "2026-12-22", time: "16:20", url: expect.stringMatching(/^https?:\/\/[^/]+\/app\/weather$/) })
    expect(first.json.alerts).toEqual([
      { key: "rain:2026-12-22T16:45", kind: "rain", emoji: "🌧", title: "Moderate rain in ~25 min", detail: "16:45–17:45, up to 2 mm · 6°", note: null },
    ])
    // Not sent until acked.
    expect((await due()).json.alerts).toHaveLength(1)
    const ack = await call(routes.weatherAlertsAckPOST, "POST", `${P}/ack`, { keys: ["rain:2026-12-22T16:45"] })
    expect(ack.json).toEqual({ acked: 1 })
    expect((await call(routes.weatherAlertsAckPOST, "POST", `${P}/ack`, { keys: ["rain:2026-12-22T16:45"] })).json).toEqual({ acked: 0 })
    expect((await due()).json.alerts).toEqual([])
    // The next poll says 17:00: the same shower.
    at("16:30")
    fake.wet = { "17:15": 0.9, "17:30": 0.5 }
    expect((await due()).json.alerts).toEqual([])
  })

  it("says nothing outside the windows or in quiet hours, without asking Open-Meteo", async () => {
    fake.calls.nowcast = 0
    fake.wet = { "12:30": 1 }
    at("12:00")
    expect((await due()).json.alerts).toEqual([])
    fake.wet = { "22:30": 1 }
    at("22:10")
    expect((await due()).json.alerts).toEqual([])
    expect(fake.calls.nowcast).toBe(0)
  })

  it("opens an hour before a calendar event with a place, and names it", async () => {
    at("12:00")
    fake.wet = { "12:30": 1.2 }
    const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)
    await asOwner(async () => {
      const { actions: calendar } = await import("@/modules/calendar/actions")
      await calendar.create.handler(
        calendar.create.input.parse({
          title: `Dentist ${marker}`,
          location: "Vinohradská 12",
          allDay: false,
          startDate: "2026-12-22",
          startTime: "12:40",
          endDate: "2026-12-22",
          endTime: "13:30",
          timezone: "Europe/Prague",
        }),
      )
    })
    const { json } = await due()
    expect(json.alerts).toHaveLength(1)
    expect(json.alerts[0]).toMatchObject({
      key: "rain:2026-12-22T12:15",
      title: "Moderate rain in ~15 min",
      note: `Before Dentist ${marker} at 12:40 · Vinohradská 12`,
    })
  })

  it("sends poor air once a day, and only when it's poor within two hours", async () => {
    fake.wet = {}
    at("16:10")
    fake.aqi = Array.from({ length: 24 }, (_, h) => (h >= 19 ? 72 : 45))
    expect((await due()).json.alerts).toEqual([])
    fake.aqi = Array.from({ length: 24 }, (_, h) => (h >= 18 ? 84 : 45))
    const { json } = await due()
    expect(json.alerts).toEqual([
      { key: "air:2026-12-22", kind: "air", emoji: "😷", title: "Air is getting bad", detail: "AQI 84 (very poor) from 18:00", note: null },
    ])
    await call(routes.weatherAlertsAckPOST, "POST", `${P}/ack`, { keys: ["air:2026-12-22"] })
    fake.calls.air = 0
    at("17:30")
    expect((await due()).json.alerts).toEqual([])
    // Already sent today: not even asked.
    expect(fake.calls.air).toBe(0)
  })

  it("mutes the rest of the day from Telegram", async () => {
    at("16:40")
    fake.wet = { "17:15": 1 }
    await admin`delete from osbot_deliveries where owner_id = ${owner} and kind = 'rain'`
    expect((await due()).json.alerts).toHaveLength(1)
    const muted = await call(routes.weatherAlertsMutePOST, "POST", `${P}/mute`, {})
    expect(muted.json).toEqual({ mutedOn: "2026-12-22", label: "Muted until tomorrow" })
    expect((await due()).json.alerts).toEqual([])
    const [row] = await admin`select muted_on::text from weather_alert_settings where owner_id = ${owner}`
    expect(row!.muted_on).toBe("2026-12-22")
    await admin`update weather_alert_settings set muted_on = null where owner_id = ${owner}`
  })

  it("sends nothing when both alerts are off", async () => {
    at("16:40")
    await actAs((await loadViewer(owner))!, () =>
      actions.setAlertSettings.handler(
        actions.setAlertSettings.input.parse({ enabled: false, air: false, weekdays: [{ from: "07:00", to: "21:00" }], weekend: [], beforeEvents: true }),
      ),
    )
    fake.calls.nowcast = 0
    expect((await due()).json.alerts).toEqual([])
    expect(fake.calls.nowcast).toBe(0)
  })

  it("refuses keys it doesn't know", async () => {
    const bad = await call(routes.weatherAlertsAckPOST, "POST", `${P}/ack`, { keys: ["snow:2026-12-22"] })
    expect(bad.status).toBe(400)
    expect((await call(routes.weatherAlertsAckPOST, "POST", `${P}/ack`, { keys: [] })).status).toBe(400)
  })
})
