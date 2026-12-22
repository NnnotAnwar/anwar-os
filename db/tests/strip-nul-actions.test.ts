// NUL in server actions: `pnpm test:db`. Postgres text can't hold "\0", so a
// pasted one failed the insert. API, MCP and sync bodies were stripped where
// they're parsed; server actions end in a module action's handler, and
// defineAction strips there.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actions: notes } = await import("@/modules/notes/actions")
const { actions: inbox } = await import("@/modules/inbox/actions")
const { actions: tasks } = await import("@/modules/tasks/actions")
const { actions: ideas } = await import("@/modules/ideas/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
let owner = ""
let createdOwner = false

async function asOwner<T>(fn: () => Promise<T>) {
  return actAs((await loadViewer(owner))!, fn)
}

beforeAll(async () => {
  const [o] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (o?.id) {
    owner = o.id
  } else {
    owner = `test-nul-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
})

afterAll(async () => {
  await admin`delete from inbox_items where owner_id = ${owner} and text like ${`%${run}%`}`
  await admin`delete from notes_notes where owner_id = ${owner} and title like ${`%${run}%`}`
  await admin`delete from tasks_tasks where owner_id = ${owner} and title like ${`%${run}%`}`
  await admin`delete from ideas_ideas where owner_id = ${owner} and title like ${`%${run}%`}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("NUL in action input", () => {
  it("is dropped from a note's title and body instead of failing the insert", async () => {
    const { id } = await asOwner(() => notes.create.handler({ title: `Pas\0ted ${run}`, body: "a\0b" }))
    const [row] = await admin<{ title: string; body: string }[]>`select title, body from notes_notes where id = ${id}`
    expect(row).toEqual({ title: `Pasted ${run}`, body: "ab" })
  })

  it("is dropped from an inbox capture", async () => {
    const item = await asOwner(() => inbox.capture.handler({ text: `Cap\0ture ${run}`, source: "app" }))
    expect(item.text).toBe(`Capture ${run}`)
  })

  it("is dropped from a quick-added task and an idea", async () => {
    const task = await asOwner(() => tasks.quickAdd.handler({ text: `Ta\0sk ${run}`, listId: null, dueToday: false }))
    expect(task.title).toBe(`Task ${run}`)
    const { id } = await asOwner(() =>
      ideas.create.handler({ title: `Id\0ea ${run}`, body: "x\0", status: "raw", tags: ["t\0ag"], isPublic: false }),
    )
    const [row] = await admin<{ title: string; body: string; tags: string[] }[]>`
      select title, body, tags from ideas_ideas where id = ${id}`
    expect(row).toEqual({ title: `Idea ${run}`, body: "x", tags: ["tag"] })
  })
})
