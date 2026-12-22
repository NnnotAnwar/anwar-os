// Books & films: `pnpm test:db`. Same harness as now.test.ts.
// media_items is private (RLS: own rows only, no public read). The /now page
// gets the site owner's in-progress items that aren't hidden, while the
// section is on, through app.now_media(), with kind, title, creator and cover
// only. The actions date starts and finishes, count per year, and say when a
// write touched /now. osbot's /reading endpoints run them as the owner.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

// The osbot handlers start with `await connection()`; outside Next there is no request scope for it.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}))

const SECRET = `osbot-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actAs, loadViewer } = await import("@/core/auth")
const { actions } = await import("@/modules/media/actions")
const { createMediaInput } = await import("@/modules/media/schema")
const routes = await import("@/modules/osbot/media-routes")
const { capture, undoCapture } = await import("@/modules/osbot/capture")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const bob = `test-media-bob-${run}`
let owner = ""
let createdOwner = false
let today = ""
let savedSettings: Record<string, unknown> | undefined

function as<T>(viewer: string | null, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${viewer ?? ""}, true)`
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

async function asUser<T>(id: string, fn: () => Promise<T>) {
  const viewer = await loadViewer(id)
  return actAs(viewer!, fn)
}

const asOwner = <T>(fn: () => Promise<T>) => asUser(owner, fn)

beforeAll(async () => {
  const [row] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-media-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  await admin`
    insert into auth."user" (id, name, email, email_verified)
    values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
  const [d] = await admin<{ today: string }[]>`
    select (now() at time zone coalesce(nullif(timezone, ''), 'Europe/Prague'))::date::text as today
      from auth."user" where id = ${owner}`
  today = d!.today
  const [existing] = await admin`select * from now_settings where owner_id = ${owner}`
  savedSettings = existing
  await admin`delete from now_settings where owner_id = ${owner}`
})

afterAll(async () => {
  await admin`delete from media_items where title like ${`%${run}`}`
  await admin`delete from now_settings where owner_id in (${owner}, ${bob})`
  if (savedSettings && !createdOwner) await admin`insert into now_settings ${admin(savedSettings)}`
  await admin`delete from auth."user" where id = ${bob}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

const title = (t: string) => `${t} ${run}`

async function add(viewer: string, t: string, extra: { kind?: string; status?: string; show_on_now?: boolean; notes?: string } = {}) {
  const [row] = await as(viewer, (sql) => sql<{ id: string }[]>`
    insert into media_items (kind, title, creator, cover_url, status, show_on_now, notes, rating)
    values (${extra.kind ?? "book"}, ${title(t)}, 'Someone', 'https://covers.openlibrary.org/b/id/1-M.jpg',
            ${extra.status ?? "want"}, ${extra.show_on_now ?? true}, ${extra.notes ?? `private notes ${run}`}, 4)
    returning id`)
  return row!.id
}

type NowMediaRow = { id: string; kind: string; title: string; creator: string; cover_url: string; updated_at: Date }

async function publicMedia() {
  const rows = await as(null, (sql) => sql<NowMediaRow[]>`select * from app.now_media()`)
  return rows.filter((r) => r.title.endsWith(run))
}

describe("media_items RLS", () => {
  it("keeps every item private: visitors and other users neither read nor change it", async () => {
    const id = await add(owner, "Private", { status: "in_progress" })
    expect(await as(null, (sql) => sql`select id from media_items where id = ${id}`)).toHaveLength(0)
    expect(await as(bob, (sql) => sql`select id from media_items where id = ${id}`)).toHaveLength(0)
    expect((await as(bob, (sql) => sql`update media_items set title = 'hijacked' where id = ${id}`)).count).toBe(0)
    expect((await as(bob, (sql) => sql`delete from media_items where id = ${id}`)).count).toBe(0)
    expect(await pgError(as(bob, (sql) => sql`insert into media_items (owner_id, kind, title) values (${owner}, 'book', ${title("Planted")})`))).toBe("42501")
  })

  it("checks kind, status, rating, cover and dates in the table too", async () => {
    const bad = [
      stmt`insert into media_items (kind, title) values ('podcast', ${title("x")})`,
      stmt`insert into media_items (kind, title, rating) values ('book', ${title("x")}, 6)`,
      stmt`insert into media_items (kind, title, cover_url) values ('book', ${title("x")}, 'http://example.com/a.jpg')`,
      stmt`insert into media_items (kind, title, started_on, finished_on) values ('book', ${title("x")}, '2026-05-02', '2026-05-01')`,
      stmt`insert into media_items (kind, title, status) values ('book', ${title("x")}, 'reading')`,
    ]
    for (const statement of bad) expect(await pgError(as(owner, (tx) => tx.unsafe(statement.text, statement.values)))).toBe("23514")
  })
})

// A tiny tagged template that keeps text and values apart, for the table checks above.
function stmt(strings: TemplateStringsArray, ...values: (string | number)[]) {
  return { text: strings.reduce((acc, s, i) => acc + s + (i < values.length ? `$${i + 1}` : ""), ""), values }
}

describe("media on /now", () => {
  it("lists the site owner's items in progress, books first, with no notes or rating", async () => {
    const book = await add(owner, "Reading", { status: "in_progress" })
    const series = await add(owner, "Watching", { kind: "series", status: "in_progress" })
    const hidden = await add(owner, "Hidden", { status: "in_progress", show_on_now: false })
    const wanted = await add(owner, "Wanted")
    const done = await add(owner, "Done", { status: "done" })
    const bobs = await add(bob, "Bobs", { status: "in_progress" })

    const ours = new Set([book, series, hidden, wanted, done, bobs])
    const rows = (await publicMedia()).filter((r) => ours.has(r.id))
    expect(rows.map((r) => r.id)).toEqual([book, series])
    for (const id of [hidden, wanted, done, bobs]) expect(rows.map((r) => r.id)).not.toContain(id)
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual(["cover_url", "creator", "id", "kind", "title", "updated_at"])
      expect(JSON.stringify(row)).not.toContain("private notes")
    }
  })

  it("follows the section switch, on when the owner never saved settings", async () => {
    const id = await add(owner, "Switch", { status: "in_progress" })
    expect((await publicMedia()).map((r) => r.id)).toContain(id)
    await as(owner, (sql) => sql`insert into now_settings (show_media) values (false) on conflict (owner_id) do update set show_media = false`)
    expect(await publicMedia()).toEqual([])
    await as(owner, (sql) => sql`update now_settings set show_media = true`)
    expect((await publicMedia()).map((r) => r.id)).toContain(id)
  })
})

describe("media actions", () => {
  it("create on the want list privately, and say whether /now changed", async () => {
    const want = await asOwner(() => actions.create.handler(createMediaInput.parse({ kind: "book", title: title("Want") })))
    expect(want.nowPage).toBe(false)
    const reading = await asOwner(() =>
      actions.create.handler(createMediaInput.parse({ kind: "book", title: title("Started"), status: "in_progress" })),
    )
    expect(reading.nowPage).toBe(true)
    const item = await asOwner(() => actions.get.handler({ id: reading.id }))
    expect(item).toMatchObject({ status: "in_progress", startedOn: today, finishedOn: null })
  })

  it("date a finish today, keep the rating, and count it in this year's tally", async () => {
    const id = await add(owner, "Finish", { kind: "film", status: "in_progress" })
    const before = await asOwner(() => actions.stats.handler({}))
    const { item, nowPage } = await asOwner(() => actions.setStatus.handler({ id, status: "done", rating: 5 }))
    expect(nowPage).toBe(true)
    expect(item).toMatchObject({ status: "done", finishedOn: today, rating: 5 })
    const after = await asOwner(() => actions.stats.handler({}))
    const year = Number(today.slice(0, 4))
    const films = (s: typeof after) => s.years.find((y) => y.year === year)?.film ?? 0
    expect(films(after)).toBe(films(before) + 1)
    expect(after.statuses.done).toBe(before.statuses.done + 1)
    const done = await asOwner(() => actions.list.handler({ status: ["done"], year, kind: ["film"], limit: 500 }))
    expect(done.map((i) => i.id)).toContain(id)
  })

  it("start again something finished on an earlier day (done → want → start) without a finish before the start", async () => {
    const id = await add(owner, "Again")
    await as(owner, (sql) => sql`update media_items set status = 'done', finished_on = '2025-03-01' where id = ${id}`)
    await asOwner(() => actions.setStatus.handler({ id, status: "want" }))
    const { item } = await asOwner(() => actions.setStatus.handler({ id, status: "in_progress" }))
    expect(item).toMatchObject({ status: "in_progress", startedOn: today, finishedOn: null })
    // The old finish isn't lost: it's a line in the notes now.
    expect(item.notes).toBe(`private notes ${run}\nRead before, finished 2025-03-01.`)
  })

  it("rate something done without a finish date and leave it undated", async () => {
    const id = await add(owner, "Undated")
    await as(owner, (sql) => sql`update media_items set status = 'done' where id = ${id}`)
    const { item } = await asOwner(() => actions.setStatus.handler({ id, status: "done", rating: 2 }))
    expect(item).toMatchObject({ status: "done", finishedOn: null, startedOn: null, rating: 2 })
  })

  it("start something on the want list when progress is logged", async () => {
    const id = await add(owner, "Progress")
    const { item, nowPage } = await asOwner(() => actions.setProgress.handler({ id, currentPage: 42, totalPages: 300 }))
    expect(item).toMatchObject({ status: "in_progress", startedOn: today, currentPage: 42, totalPages: 300 })
    expect(nowPage).toBe(true)
  })

  it("search the viewer's own items only, by title, creator, notes or tags", async () => {
    const mine = await add(owner, "Searchable", { notes: `whale ${run}` })
    await add(bob, "Searchable")
    const found = await asOwner(() => actions.search.handler({ query: `whale ${run}`, limit: 10 }))
    expect(found.map((i) => i.id)).toEqual([mine])
    const byTitle = await asOwner(() => actions.list.handler({ query: title("Searchable"), limit: 10 }))
    expect(byTitle.map((i) => i.id)).toEqual([mine])
  })

  it("hide from /now and delete; another user's item is gone for them", async () => {
    const id = await add(owner, "Toggle", { status: "in_progress" })
    expect(await asOwner(() => actions.setShowOnNow.handler({ id, value: false }))).toEqual({ showOnNow: false, nowPage: true })
    expect((await publicMedia()).map((r) => r.id)).not.toContain(id)
    await expect(asUser(bob, () => actions.setStatus.handler({ id, status: "done" }))).rejects.toThrow("no longer exists")
    expect(await asUser(bob, () => actions.delete.handler({ id }))).toEqual({ nowPage: false })
    expect(await asOwner(() => actions.delete.handler({ id }))).toEqual({ nowPage: false })
    expect(await asOwner(() => actions.get.handler({ id }))).toBeNull()
  })
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = Record<string, any>

async function call(handler: (r: Request) => Promise<Response>, method: "GET" | "POST", path: string, body?: unknown) {
  const raw = body === undefined ? "" : JSON.stringify(body)
  const response = await handler(
    new Request(`http://127.0.0.1:3303${path}`, {
      method,
      headers: { "content-type": "application/json", ...signedHeaders(SECRET, { method, path, body: raw }) },
      body: method === "POST" ? raw : undefined,
    }),
  )
  return { status: response.status, json: (await response.json()) as Json }
}

describe("osbot /reading and Save as book / film", () => {
  it("lists what's in progress, logs the next episode and a page, and finishes with a rating", async () => {
    const series = await add(owner, "Bot series", { kind: "series", status: "in_progress" })
    const book = await add(owner, "Bot book", { status: "in_progress" })

    const card = await call(routes.mediaGET, "GET", "/api/internal/osbot/media")
    expect(card.status).toBe(200)
    expect(card.json.items.map((i: Json) => i.id)).toEqual(expect.arrayContaining([series, book]))
    expect(card.json.year).toMatch(/^\d{4}: /)

    const ep = await call(routes.mediaProgressPOST, "POST", "/api/internal/osbot/media/progress", { id: series, nextEpisode: true })
    expect(ep.json.item).toMatchObject({ label: "S1 · E1", next: { season: 1, episode: 2 } })
    const page = await call(routes.mediaProgressPOST, "POST", "/api/internal/osbot/media/progress", { id: book, page: 150, totalPages: 600 })
    expect(page.json.item).toMatchObject({ label: "p. 150 of 600 · 25 %", percent: 25 })

    const done = await call(routes.mediaDonePOST, "POST", "/api/internal/osbot/media/done", { id: book, rating: 4 })
    expect(done.json.item).toMatchObject({ rating: 4 })
    expect(done.json.items.map((i: Json) => i.id)).not.toContain(book)

    const gone = await call(routes.mediaDonePOST, "POST", "/api/internal/osbot/media/done", { id: "00000000-0000-4000-8000-000000000000" })
    expect(gone.status).toBe(404)
    expect((await call(routes.mediaProgressPOST, "POST", "/api/internal/osbot/media/progress", { id: book })).status).toBe(400)
  })

  it("saves a forwarded title as a book on the want list, and Undo deletes it", async () => {
    const saved = await asOwner(() => capture({ kind: "book", text: `${title("Captured")} https://openlibrary.org/works/OL893414W` }))
    expect(saved).toMatchObject({ kind: "book", title: title("Captured") })
    const item = await asOwner(() => actions.get.handler({ id: saved.id }))
    expect(item).toMatchObject({ status: "want", url: "https://openlibrary.org/works/OL893414W" })
    await asOwner(() => undoCapture({ kind: "book", id: saved.id }))
    expect(await asOwner(() => actions.get.handler({ id: saved.id }))).toBeNull()
  })
})
