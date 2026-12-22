// Calendar subscriptions (ICS feeds copied into the calendar): import, refresh,
// read-only events, RLS, and a subscribed shift making a work day.
// `pnpm test:db`. The network fetch is replaced by fixtures.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const feed: { body: string; status: 200 | 304; etag: string | null; fail?: string } = { body: "", status: 200, etag: '"v1"' }
vi.mock("@/modules/calendar/feed-fetch", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/modules/calendar/feed-fetch")>()
  return {
    ...real,
    fetchFeed: vi.fn(async () => {
      if (feed.fail) throw new real.SubscriptionError(feed.fail)
      return feed.status === 304 ? { status: 304 } : { status: 200, text: feed.body, etag: feed.etag }
    }),
  }
})

const { actAs, loadViewer } = await import("@/core/auth")
const { actions } = await import("@/modules/calendar/actions")
const subs = await import("@/modules/calendar/subscriptions")
const { workShiftOn } = await import("@/modules/calendar/work-days")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
const alice = `test-subs-alice-${run}`
const bob = `test-subs-bob-${run}`
const TZ = "Europe/Prague"
const as = async <T>(who: string, fn: () => Promise<T>) => actAs((await loadViewer(who))!, fn)

const ics = (...events: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Shiftella · Shifts", ...events, "END:VCALENDAR"].join("\r\n")
const shift = (uid: string, day: string, title = "Shift · San Carlo") =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:${day}T100000Z\r\nDTEND:${day}T220000Z\r\nSUMMARY:${title}\r\nLOCATION:San Carlo\r\nEND:VEVENT`
const vacation = `BEGIN:VEVENT\r\nUID:off-1\r\nDTSTART;VALUE=DATE:20301224\r\nDTEND;VALUE=DATE:20301227\r\nSUMMARY:Vacation\r\nEND:VEVENT`

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`insert into auth."user" (id, name, email, email_verified, timezone) values (${id}, ${id}, ${`${id}@test.local`}, true, ${TZ})`
  }
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await admin.end()
})

let subId = ""

describe("calendar subscriptions", () => {
  it("subscribes: reads the feed first, names it from the feed, imports its events as Work", async () => {
    feed.body = ics(shift("s1", "20301211"), shift("s2", "20301212"), vacation)
    const sub = await as(alice, () => subs.subscribe({ url: "webcal://xyz.supabase.co/functions/v1/calendar-feed?token=secret123", category: "work" }, TZ))
    subId = sub.id
    expect(sub).toMatchObject({ name: "Shiftella · Shifts", category: "work", enabled: true, eventCount: 3, lastError: null })
    expect(sub.link).not.toContain("secret123")
    const rows = await admin`select title, category, all_day, external_uid from calendar_events where owner_id = ${alice} order by start_at`
    expect(rows.map((r) => [r.external_uid, r.category, r.all_day])).toEqual([
      ["s1", "work", false],
      ["s2", "work", false],
      ["off-1", "work", true],
    ])
    const [stored] = await admin`select url from calendar_subscriptions where id = ${subId}`
    expect(stored!.url).toBe("https://xyz.supabase.co/functions/v1/calendar-feed?token=secret123")
  })

  it("a subscribed shift makes a work day; all-day time off doesn't", async () => {
    expect(await as(alice, () => workShiftOn("2030-12-11", TZ))).toMatchObject({ title: "Shift · San Carlo", from: "11:00", to: "23:00" })
    expect(await as(alice, () => workShiftOn("2030-12-24", TZ))).toBeNull()
  })

  it("refreshes: changed events update, gone ones go, new ones come; 304 keeps them", async () => {
    feed.body = ics(shift("s1", "20301211", "Shift · San Carlo (late)"), shift("s3", "20301213"))
    feed.etag = '"v2"'
    const after = await as(alice, () => subs.syncNow({ id: subId }, TZ))
    expect(after.eventCount).toBe(2)
    const rows = await admin`select external_uid, title from calendar_events where subscription_id = ${subId} order by start_at`
    expect(rows).toEqual([
      { external_uid: "s1", title: "Shift · San Carlo (late)" },
      { external_uid: "s3", title: "Shift · San Carlo" },
    ])
    feed.status = 304
    await as(alice, () => subs.syncNow({ id: subId }, TZ))
    expect(await admin`select count(*)::int as n from calendar_events where subscription_id = ${subId}`).toEqual([{ n: 2 }])
    feed.status = 200
  })

  it("a broken feed keeps the events and records the error", async () => {
    feed.fail = "The calendar link doesn't work any more (404). Copy a fresh one from the app it comes from."
    const sub = await as(alice, () => subs.syncNow({ id: subId }, TZ))
    expect(sub.lastError).toMatch(/404/)
    expect(sub.eventCount).toBe(2)
    feed.fail = undefined
    // A bad link is refused before anything is saved.
    feed.fail = "That address doesn't return a calendar (ICS)."
    await expect(as(alice, () => subs.subscribe({ url: "https://example.com/not-a-calendar", category: "work" }, TZ))).rejects.toThrow(/ICS/)
    feed.fail = undefined
    await expect(as(alice, () => subs.subscribe({ url: "http://example.com/a.ics", category: "work" }, TZ))).rejects.toThrow(/https/)
    expect(await admin`select count(*)::int as n from calendar_subscriptions where owner_id = ${alice}`).toEqual([{ n: 1 }])
  })

  it("its events are read-only here", async () => {
    const [row] = await admin`select id from calendar_events where subscription_id = ${subId} limit 1`
    await expect(as(alice, () => actions.delete.handler({ id: row!.id }))).rejects.toThrow(/subscribed calendar/)
    const detail = await as(alice, () => actions.get.handler({ id: row!.id }))
    expect(detail?.source).toEqual({ subscriptionId: subId, name: "Shiftella · Shifts" })
  })

  it("category changes reach its events; Bob sees none of it; unsubscribing removes them", async () => {
    await as(alice, () => subs.updateSubscription({ id: subId, category: "personal" }))
    expect(await admin`select distinct category from calendar_events where subscription_id = ${subId}`).toEqual([{ category: "personal" }])
    expect(await as(bob, () => subs.listSubscriptions())).toEqual([])
    await expect(as(bob, () => subs.syncNow({ id: subId }, TZ))).rejects.toThrow(/gone/)
    expect(await as(bob, () => subs.unsubscribe({ id: subId }))).toEqual({ deleted: 0 })
    expect(await as(alice, () => subs.unsubscribe({ id: subId }))).toEqual({ deleted: 1 })
    expect(await admin`select count(*)::int as n from calendar_events where owner_id = ${alice}`).toEqual([{ n: 0 }])
  })

  it("a series with an EXDATE and a cancelled instance comes in without them, and keeps no ETag", async () => {
    const now = new Date("2030-12-02T12:00:00Z")
    feed.etag = '"series"'
    feed.body = ics(
      "BEGIN:VEVENT\r\nUID:yoga\r\nDTSTART;TZID=Europe/Prague:20301202T180000\r\nDURATION:PT1H\r\nRRULE:FREQ=WEEKLY;COUNT=4\r\nEXDATE;TZID=Europe/Prague:20301209T180000\r\nSUMMARY:Yoga\r\nEND:VEVENT",
      "BEGIN:VEVENT\r\nUID:yoga\r\nRECURRENCE-ID;TZID=Europe/Prague:20301216T180000\r\nDTSTART;TZID=Europe/Prague:20301216T180000\r\nSTATUS:CANCELLED\r\nEND:VEVENT",
    )
    const sub = await as(alice, () => subs.subscribe({ url: "https://cal.example.com/yoga.ics", category: "personal" }, TZ))
    const [row] = await admin`select * from calendar_subscriptions where id = ${sub.id}`
    await as(alice, () => subs.syncSubscription(row as never, TZ, now))
    const rows = await admin`select start_at, rrule from calendar_events where subscription_id = ${sub.id} order by start_at`
    expect(rows.map((r) => [(r.start_at as Date).toISOString(), r.rrule])).toEqual([
      ["2030-12-02T17:00:00.000Z", null],
      ["2030-12-23T17:00:00.000Z", null],
    ])
    // Written out for a window around now: the next sync must read the feed again, not take a 304.
    expect(await admin`select etag from calendar_subscriptions where id = ${sub.id}`).toEqual([{ etag: null }])
    await as(alice, () => subs.unsubscribe({ id: sub.id }))
  })

  it("a feed with years of history still brings in what's coming", async () => {
    const now = new Date("2030-12-02T12:00:00Z")
    const old = Array.from({ length: 5200 }, (_, i) => {
      const day = new Date(Date.UTC(2010, 0, 1) + i * 86_400_000).toISOString().slice(0, 10).replaceAll("-", "")
      return shift(`old-${i}`, day)
    })
    feed.body = ics(...old, shift("next", "20301210"))
    const sub = await as(alice, () => subs.subscribe({ url: "https://cal.example.com/history.ics", category: "work" }, TZ))
    const [row] = await admin`select * from calendar_subscriptions where id = ${sub.id}`
    await as(alice, () => subs.syncSubscription(row as never, TZ, now))
    expect(await admin`select external_uid from calendar_events where subscription_id = ${sub.id}`).toEqual([{ external_uid: "next" }])
    await as(alice, () => subs.unsubscribe({ id: sub.id }))
  })

  it("an event can't point at someone else's subscription", async () => {
    feed.body = ics(shift("b1", "20301211"))
    const bobs = await as(bob, () => subs.subscribe({ url: "https://cal.example.com/bob.ics", category: "work" }, TZ))
    const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
    const err = await app
      .begin(async (sql) => {
        await sql`select set_config('app.user_id', ${alice}, true)`
        await sql`insert into calendar_events (title, start_at, end_at, subscription_id, external_uid) values ('x', now(), now(), ${bobs.id}, 'z')`
      })
      .catch((e: { code?: string }) => e.code)
    await app.end()
    expect(err).toBe("23503")
  })
})
