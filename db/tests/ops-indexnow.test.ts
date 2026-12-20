// IndexNow: `pnpm test:db`. RLS on ops_indexnow_urls / ops_indexnow_runs, the
// signed /api/internal/indexnow/sync, and the sync itself against the real
// sitemap data, with IndexNow faked (no request leaves the machine): first run
// sends every sitemap URL, then only what changed; a refused submission keeps
// the record for the next run; a 429 pauses syncs for an hour.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/lib/signed-request"

const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))
// The public reads are "use cache" functions; outside Next their cache calls are no-ops.
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  cacheTag: vi.fn(),
  cacheLife: vi.fn(),
}))

const ORIGIN = "http://127.0.0.1:3303"
process.env.BETTER_AUTH_URL = ORIGIN
process.env.BETTER_AUTH_SECRET ??= `indexnow-test-${randomBytes(24).toString("hex")}`

const { actAs, loadViewer } = await import("@/core/auth")
const { INDEXNOW_ENDPOINT, INDEXNOW_KEY, INDEXNOW_SIGNATURE_HEADERS, INDEXNOW_SYNC_PATH, indexNowApiSecret } = await import("@/lib/indexnow")
const { syncIndexNow, getIndexNowState } = await import("@/modules/ops/indexnow")
const { indexNowSyncPOST } = await import("@/modules/ops/indexnow-api")
const { PUBLIC_TOOLS } = await import("@/modules/tools/catalog")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const bob = `test-indexnow-bob-${run}`
let owner = ""
let createdOwner = false
let savedUrls: Record<string, unknown>[] = []
let savedRuns: Record<string, unknown>[] = []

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

async function asOwner<T>(fn: () => Promise<T>) {
  const viewer = await loadViewer(owner)
  return actAs(viewer!, fn)
}

/** A fake api.indexnow.org: answers `status` and remembers what it got. */
function fakeIndexNow(status: number) {
  const bodies: { host: string; key: string; keyLocation: string; urlList: string[] }[] = []
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe(INDEXNOW_ENDPOINT)
    bodies.push(JSON.parse(init!.body as string))
    return new Response("", { status })
  })
  return { fetchImpl: fetchImpl as unknown as typeof fetch, bodies, calls: () => fetchImpl.mock.calls.length }
}

const sync = (fetchImpl: typeof fetch, now?: Date) => asOwner(() => syncIndexNow("content", { enabled: true, fetchImpl, now }))
const recorded = async () =>
  (await admin<{ url: string }[]>`select url from ops_indexnow_urls where owner_id = ${owner} order by url`).map((r) => r.url)

beforeAll(async () => {
  const [o] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (o?.id) {
    owner = o.id
  } else {
    owner = `test-indexnow-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  await admin`insert into auth."user" (id, name, email, email_verified) values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
  // Keep the owner's real IndexNow record aside, restore it after.
  savedUrls = await admin`select * from ops_indexnow_urls where owner_id = ${owner}`
  savedRuns = await admin`select * from ops_indexnow_runs where owner_id = ${owner}`
  await admin`delete from ops_indexnow_urls where owner_id = ${owner}`
  await admin`delete from ops_indexnow_runs where owner_id = ${owner}`
})

afterAll(async () => {
  await admin`delete from ops_indexnow_urls where owner_id = ${owner}`
  await admin`delete from ops_indexnow_runs where owner_id = ${owner}`
  for (const r of savedUrls) await admin`insert into ops_indexnow_urls ${admin(r)}`
  for (const r of savedRuns) await admin`insert into ops_indexnow_runs ${admin(r)}`
  await admin`delete from auth."user" where id = ${bob}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

async function call(body: unknown, secret: string | null | undefined = indexNowApiSecret(process.env.BETTER_AUTH_SECRET)) {
  const raw = JSON.stringify(body)
  const headers = secret ? signedHeaders(secret, { method: "POST", path: INDEXNOW_SYNC_PATH, body: raw }, INDEXNOW_SIGNATURE_HEADERS) : {}
  const response = await indexNowSyncPOST(
    new Request(`${ORIGIN}${INDEXNOW_SYNC_PATH}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw }),
  )
  return { status: response.status, json: (await response.json()) as Record<string, unknown> }
}

describe("the sync endpoint", () => {
  it("refuses unsigned calls and calls signed with BETTER_AUTH_SECRET itself", async () => {
    expect((await call({ trigger: "deploy" }, null)).status).toBe(401)
    expect((await call({ trigger: "deploy" }, process.env.BETTER_AUTH_SECRET)).status).toBe(401)
  })

  it("checks its input", async () => {
    expect(await call({ trigger: "nope" })).toMatchObject({ status: 400, json: { error: "invalid_input" } })
  })

  it("does nothing outside production on the real host (here: a test run on 127.0.0.1)", async () => {
    expect(await call({ trigger: "deploy" })).toEqual({ status: 200, json: { status: "skipped", reason: "disabled" } })
    expect(await recorded()).toEqual([])
  })
})

describe("syncIndexNow", () => {
  it("sends every sitemap URL the first time, and records them", async () => {
    const indexNow = fakeIndexNow(202)
    const result = await sync(indexNow.fetchImpl)
    expect(result).toMatchObject({ status: "ok", httpStatus: 202 })
    expect(indexNow.calls()).toBe(1)
    const [body] = indexNow.bodies
    expect(body).toMatchObject({ host: "127.0.0.1:3303", key: INDEXNOW_KEY, keyLocation: `${ORIGIN}/${INDEXNOW_KEY}.txt` })
    expect(body!.urlList).toEqual(expect.arrayContaining([`${ORIGIN}/`, `${ORIGIN}/cv`, `${ORIGIN}/tools`, `${ORIGIN}/tools/${PUBLIC_TOOLS[0]!.slug}`]))
    expect(await recorded()).toEqual([...body!.urlList].sort())
  })

  it("then sends nothing while nothing changed", async () => {
    const indexNow = fakeIndexNow(200)
    expect(await sync(indexNow.fetchImpl)).toMatchObject({ status: "skipped", reason: "unchanged" })
    expect(indexNow.calls()).toBe(0)
  })

  it("keeps the record as it was when IndexNow refuses, so the next run sends the same", async () => {
    // A page IndexNow hasn't heard of (as if just published) and one that left the sitemap.
    await admin`delete from ops_indexnow_urls where owner_id = ${owner} and url = ${`${ORIGIN}/contact`}`
    await admin`insert into ops_indexnow_urls (owner_id, url, lastmod) values (${owner}, ${`${ORIGIN}/writing/gone-${run}`}, now())`
    const before = await recorded()

    const refused = fakeIndexNow(403)
    expect(await sync(refused.fetchImpl)).toMatchObject({ status: "failed", httpStatus: 403, urls: 2 })
    expect(refused.bodies[0]!.urlList).toEqual([`${ORIGIN}/contact`, `${ORIGIN}/writing/gone-${run}`])
    expect(await recorded()).toEqual(before)
    const [failed] = await admin`select * from ops_indexnow_runs where owner_id = ${owner} order by created_at desc limit 1`
    expect(failed).toMatchObject({ trigger: "content", status: "failed", http_status: 403, url_count: 2 })
    expect(failed!.paths).toEqual(["/contact", `/writing/gone-${run}`])
    expect(failed!.error).toContain("key not valid")
  })

  it("pauses for an hour after a 429, then sends what's still pending", async () => {
    const t0 = new Date(Date.now() + 60_000)
    const busy = fakeIndexNow(429)
    expect(await sync(busy.fetchImpl, t0)).toMatchObject({ status: "failed", httpStatus: 429 })

    const meanwhile = fakeIndexNow(200)
    expect(await sync(meanwhile.fetchImpl, new Date(t0.getTime() + 5 * 60_000))).toMatchObject({ status: "skipped", reason: "cooldown" })
    expect(meanwhile.calls()).toBe(0)

    const later = fakeIndexNow(200)
    expect(await sync(later.fetchImpl, new Date(t0.getTime() + 61 * 60_000))).toMatchObject({ status: "ok", httpStatus: 200, urls: 2 })
    expect(later.bodies[0]!.urlList).toEqual([`${ORIGIN}/contact`, `${ORIGIN}/writing/gone-${run}`])
    const urls = await recorded()
    expect(urls).toContain(`${ORIGIN}/contact`)
    expect(urls).not.toContain(`${ORIGIN}/writing/gone-${run}`)
  })

  it("shows the owner the last submission in Ops", async () => {
    const state = await asOwner(() => getIndexNowState())
    expect(state).toMatchObject({
      enabled: false,
      keyPath: `/${INDEXNOW_KEY}.txt`,
      latest: { trigger: "content", status: "ok", httpStatus: 200, urlCount: 2, statusText: "OK: URLs received" },
      lastOk: null,
      tracked: (await recorded()).length,
    })
  })
})

describe("row-level security", () => {
  it("keeps the record and the runs to their owner", async () => {
    expect(await as(bob, (sql) => sql`select * from ops_indexnow_urls`)).toHaveLength(0)
    expect(await as(bob, (sql) => sql`select * from ops_indexnow_runs`)).toHaveLength(0)
    expect(await as(null, (sql) => sql`select * from ops_indexnow_urls`)).toHaveLength(0)
    expect(
      await pgError(as(bob, (sql) => sql`insert into ops_indexnow_urls (owner_id, url) values (${owner}, ${`${ORIGIN}/x-${run}`})`)),
    ).toBe("42501")
    expect(await as(bob, (sql) => sql`delete from ops_indexnow_urls where owner_id = ${owner} returning id`)).toHaveLength(0)
  })

  it("lets the owner change only what was sent, never a URL; runs are final", async () => {
    expect(await pgError(as(owner, (sql) => sql`update ops_indexnow_urls set url = ${`${ORIGIN}/elsewhere`}`))).toBe("42501")
    expect(await pgError(as(owner, (sql) => sql`update ops_indexnow_runs set status = 'ok'`))).toBe("42501")
    await as(owner, (sql) => sql`update ops_indexnow_urls set submitted_at = now() where url = ${`${ORIGIN}/`}`)
  })

  it("refuses what isn't a URL", async () => {
    expect(await pgError(as(owner, (sql) => sql`insert into ops_indexnow_urls (url) values ('javascript:alert(1)')`))).toBe("23514")
  })
})
