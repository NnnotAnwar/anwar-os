// Weather: RLS and checks on weather_settings, and the module's actions
// (place, today, brief) with Open-Meteo faked. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import type { Place } from "@/modules/weather/lib/places"

const fake = vi.hoisted(() => {
  // The fake rain starts at 23:00: at noon there is always a spell ahead,
  // whatever time the suite runs (Date only; timers stay real for the database).
  const noon = new Date()
  noon.setUTCHours(11, 0, 0, 0)
  vi.useFakeTimers({ toFake: ["Date"], now: noon })
  return { asked: [] as unknown[], down: false }
})

// The client caches with "use cache", which only exists inside Next: the parsed
// forecast is served from here instead (a rainy afternoon, today in Prague).
vi.mock("@/modules/weather/client", async () => {
  const { parseForecast, localTime } = await import("@/modules/weather/lib/forecast")
  const day = localTime(new Date(), "Europe/Prague").slice(0, 10)
  const times = Array.from({ length: 24 }, (_, h) => `${day}T${String(h).padStart(2, "0")}:00`)
  return {
    forecastAt: vi.fn(async (place: Place) => {
      fake.asked.push(place)
      if (fake.down) return null
      return parseForecast({
        timezone: "Europe/Prague",
        current: { time: `${day}T08:00`, temperature_2m: 4.4, weather_code: 3 },
        hourly: {
          time: times,
          temperature_2m: times.map(() => 5),
          precipitation_probability: times.map((_, h) => (h === 23 ? 90 : 0)),
          weather_code: times.map((_, h) => (h === 23 ? 61 : 3)),
        },
        daily: { time: [day], weather_code: [61], temperature_2m_max: [7.6], temperature_2m_min: [2.6] },
      })
    }),
    searchPlaces: vi.fn(async () => []),
  }
})

const { actAs, loadViewer } = await import("@/core/auth")
const { actions } = await import("@/modules/weather/actions")
const { DEFAULT_PLACE } = await import("@/modules/weather/lib/places")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-weather-alice-${run}`
const bob = `test-weather-bob-${run}`
const BRNO: Place = { name: "Brno", region: "South Moravian, Czechia", latitude: 49.19522, longitude: 16.60796, timezone: "Europe/Prague" }

function sqlAs<T>(viewer: string | null, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    if (viewer) await sql`select set_config('app.user_id', ${viewer}, true)`
    return fn(sql)
  }) as Promise<T>
}

async function as<T>(who: string, fn: () => Promise<T>) {
  const viewer = await loadViewer(who)
  return actAs(viewer!, fn)
}

async function pgError(promise: Promise<unknown>) {
  try {
    await promise
  } catch (e) {
    return (e as { code?: string }).code
  }
  return null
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

describe("weather_settings RLS", () => {
  it("keeps each place to its owner", async () => {
    await sqlAs(alice, (sql) => sql`insert into weather_settings (place, latitude, longitude, timezone) values ('Brno', 49.2, 16.6, 'Europe/Prague')`)
    const [own] = await sqlAs(alice, (sql) => sql`select owner_id, place, region from weather_settings`)
    expect(own).toEqual({ owner_id: alice, place: "Brno", region: "" })
    const bobSees = await sqlAs(bob, (sql) => sql`select count(*)::int as n from weather_settings where owner_id = ${alice}`)
    expect(bobSees[0]!.n).toBe(0)
    const anon = await sqlAs(null, (sql) => sql`select count(*)::int as n from weather_settings`)
    expect(anon[0]!.n).toBe(0)
  })

  it("never lets anyone else change, delete or claim it", async () => {
    const result = await sqlAs(bob, async (sql) => ({
      edited: (await sql`update weather_settings set place = 'x' where owner_id = ${alice}`).count,
      deleted: (await sql`delete from weather_settings where owner_id = ${alice}`).count,
    }))
    expect(result).toEqual({ edited: 0, deleted: 0 })
    const claim = sqlAs(bob, (sql) => sql`insert into weather_settings (owner_id, place, latitude, longitude, timezone) values (${alice}, 'x', 0, 0, 'UTC')`)
    expect(await pgError(claim)).toBe("42501")
  })

  it("refuses coordinates out of range and an empty place", async () => {
    const bad = (sql: string) => pgError(sqlAs(bob, (tx) => tx.unsafe(sql)))
    expect(await bad(`insert into weather_settings (place, latitude, longitude, timezone) values ('X', 91, 0, 'UTC')`)).toBe("23514")
    expect(await bad(`insert into weather_settings (place, latitude, longitude, timezone) values ('', 0, 0, 'UTC')`)).toBe("23514")
  })

  it("goes when the user goes", async () => {
    const carol = `test-weather-carol-${run}`
    await admin`insert into auth."user" (id, name, email, email_verified) values (${carol}, ${carol}, ${`${carol}@test.local`}, true)`
    await sqlAs(carol, (sql) => sql`insert into weather_settings (place, latitude, longitude, timezone) values ('Oslo', 59.9, 10.7, 'Europe/Oslo')`)
    await admin`delete from auth."user" where id = ${carol}`
    const [row] = await admin`select count(*)::int as n from weather_settings where owner_id = ${carol}`
    expect(row!.n).toBe(0)
  })
})

describe("weather actions", () => {
  it("is Prague until a place is picked", async () => {
    expect(await as(bob, () => actions.getPlace.handler({}))).toEqual({ ...DEFAULT_PLACE, saved: false })
  })

  it("saves a picked place, overwrites it, and goes back to Prague", async () => {
    expect(await as(bob, () => actions.setPlace.handler(BRNO))).toEqual({ ...BRNO, saved: true })
    const ostrava = { ...BRNO, name: "Ostrava", region: "Moravian-Silesian, Czechia", latitude: 49.83, longitude: 18.28 }
    expect(await as(bob, () => actions.setPlace.handler(ostrava))).toEqual({ ...ostrava, saved: true })
    const rows = await admin`select place, updated_at > now() - interval '1 minute' as fresh from weather_settings where owner_id = ${bob}`
    expect(rows).toEqual([{ place: "Ostrava", fresh: true }])
    expect(await as(bob, () => actions.resetPlace.handler({}))).toEqual({ ...DEFAULT_PLACE, saved: false })
    expect(await as(alice, () => actions.getPlace.handler({}))).toMatchObject({ name: "Brno", saved: true })
  })

  it("forecasts for the saved place, and gives the brief its line", async () => {
    await as(bob, () => actions.setPlace.handler(BRNO))
    fake.asked = []
    const { place, weather } = await as(bob, () => actions.today.handler({}))
    expect(place.name).toBe("Brno")
    expect(fake.asked).toEqual([{ ...BRNO, saved: true }])
    expect(weather).toMatchObject({ today: { high: 7.6, low: 2.6 }, spell: { kind: "rain", from: "23:00" } })
    expect(await as(bob, () => actions.brief.handler({}))).toEqual({ place: "Brno", emoji: "🌧", high: 8, low: 3, spell: "rain from 23:00" })
  })

  it("says nothing when the forecast is unavailable", async () => {
    fake.down = true
    expect(await as(bob, () => actions.today.handler({}))).toMatchObject({ weather: null })
    expect(await as(bob, () => actions.brief.handler({}))).toBeNull()
    fake.down = false
  })
})
