// osbot's inline mode: GET /api/internal/osbot/inline end to end against
// Postgres (`pnpm test:db`). Signed like every osbot route, acts as the site
// owner; offers links, published notes, public projects and pages as URLs,
// private notes, ideas and tasks as text, and nothing from the modules that
// must never be shared (documents, files, budget, inbox, feedback, people).
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))

const SECRET = `osbot-inline-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL = "https://os.example"

const { inlineGET } = await import("@/modules/osbot/inline-routes")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
// A word no real row contains, so every hit is a fixture.
const marker = `zi${run}`
let owner = ""
let createdOwner = false

function as<T>(viewer: string, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${viewer}, true)`
    return fn(sql)
  }) as Promise<T>
}

type Item = { id: string; kind: string; title: string; description: string; url: string | null; text: string | null; cut: boolean; thumbnail: string | null }

async function get(q?: string, secret = SECRET) {
  const path = `/api/internal/osbot/inline${q === undefined ? "" : `?q=${encodeURIComponent(q)}`}`
  const response = await inlineGET(
    new Request(`http://127.0.0.1:3303${path}`, { headers: signedHeaders(secret, { method: "GET", path, body: "" }) }),
  )
  return { status: response.status, json: (await response.json()) as { query: string; items: Item[]; failed: string[] } }
}

beforeAll(async () => {
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-inline-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  await as(owner, async (sql) => {
    await sql`insert into notes_notes (title, body) values (${`Private ${marker}`}, ${`Secret plan\n\n![scan](/api/files/x/download) and [app](/app/notes/1)`})`
    await sql`
      insert into notes_notes (title, body, is_public, slug, published_at)
      values (${`Article ${marker}`}, 'Hello world', true, ${`article-${marker}`}, now())`
    await sql`insert into links_links (url, title, note) values (${`https://${marker}.example/a`}, ${`Link ${marker}`}, 'my private remark')`
    await sql`insert into projects_projects (title, slug, is_public) values (${`Public project ${marker}`}, ${`public-${marker}`}, true)`
    await sql`insert into projects_projects (title, slug, is_public) values (${`Draft project ${marker}`}, ${`draft-${marker}`}, false)`
    await sql`insert into ideas_ideas (title, body) values (${`Idea ${marker}`}, 'Make **it** happen')`
    await sql`insert into tasks_tasks (title, notes) values (${`Task ${marker}`}, 'call first')`
    // Never offered:
    await sql`insert into inbox_items (text) values (${`Inbox ${marker}`})`
    await sql`insert into files_documents (title, body) values (${`File doc ${marker}`}, ${marker})`
    await sql`insert into documents_documents (name, expires_on) values (${`Passport ${marker}`}, '2030-05-01')`
    await sql`insert into people_people (name, notes) values (${`Person ${marker}`}, ${marker})`
    const [account] = await sql`insert into budget_accounts (name) values (${`Cash ${marker}`}) returning id`
    await sql`insert into budget_transactions (account_id, amount_minor, occurred_on, note) values (${account!.id}, -100, current_date, ${`Coffee ${marker}`})`
  })
  await admin`insert into feedback_items (owner_id, kind, message, name) values (${owner}, 'suggestion', ${`Feedback ${marker}`}, 'Eve')`
})

afterAll(async () => {
  const like = `%${marker}%`
  await admin`delete from notes_notes where title like ${like}`
  await admin`delete from links_links where url like ${like}`
  await admin`delete from projects_projects where title like ${like}`
  await admin`delete from ideas_ideas where title like ${like}`
  await admin`delete from tasks_tasks where title like ${like}`
  await admin`delete from inbox_items where text like ${like}`
  await admin`delete from files_documents where title like ${like}`
  await admin`delete from documents_documents where name like ${like}`
  await admin`delete from people_people where name like ${like}`
  await admin`delete from budget_transactions where note like ${like}`
  await admin`delete from budget_accounts where name like ${like}`
  await admin`delete from feedback_items where message like ${like}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

describe("osbot API: inline", () => {
  it("is signed like every osbot route", async () => {
    expect((await get(marker, `${SECRET}x`)).status).toBe(401)
  })

  it("offers each shareable kind the right way, and nothing else", async () => {
    const { status, json } = await get(marker)
    expect(status).toBe(200)
    expect(json.failed).toEqual([])
    const byKind = Object.fromEntries(json.items.map((i) => [i.kind, i]))
    expect(json.items.map((i) => i.kind).sort()).toEqual(["article", "idea", "link", "note", "project", "task"])

    expect(byKind.link).toMatchObject({ url: `https://${marker}.example/a`, text: null })
    expect(byKind.article).toMatchObject({ url: `https://os.example/writing/article-${marker}`, text: null })
    expect(byKind.project).toMatchObject({ title: `Public project ${marker}`, url: `https://os.example/projects/public-${marker}`, text: null })
    expect(byKind.note).toMatchObject({ url: null, text: "Secret plan\n\nscan and app" })
    expect(byKind.note!.description.startsWith("🔒 Private note")).toBe(true)
    expect(byKind.idea).toMatchObject({ url: null, text: "Make it happen" })
    expect(byKind.task).toMatchObject({ url: null, text: "call first" })

    const everything = JSON.stringify(json)
    for (const never of ["Draft project", "Inbox", "File doc", "Passport", "Person", "Coffee", "Feedback", "my private remark", "/app/", "/api/files"]) {
      expect(everything).not.toContain(never)
    }
  })

  it("answers an empty query with defaults: recent links, published writing, /now", async () => {
    const { status, json } = await get()
    expect(status).toBe(200)
    expect(json.query).toBe("")
    expect(json.items.length).toBeLessThanOrEqual(20)
    expect(json.items.find((i) => i.url === `https://${marker}.example/a`)).toBeDefined()
    expect(json.items.find((i) => i.url === `https://os.example/writing/article-${marker}`)).toBeDefined()
    expect(json.items.find((i) => i.id === "page:now")).toMatchObject({ url: "https://os.example/now" })
    for (const kind of ["note", "idea", "task"]) expect(json.items.some((i) => i.kind === kind)).toBe(false)
  })

  it("finds the /now page by name", async () => {
    const { json } = await get("now")
    expect(json.items.find((i) => i.id === "page:now")).toBeDefined()
  })

  it("refuses a query that is too long", async () => {
    expect((await get("x".repeat(101))).status).toBe(400)
  })
})
