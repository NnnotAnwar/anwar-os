// Inbox → task/note/…: `pnpm test:db`. Processing claims the item first, so
// the web app and osbot processing the same item at once make one thing, not
// two; a failed create gives the item back to the inbox.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actions: inbox } = await import("@/modules/inbox/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
let owner = ""
let createdOwner = false

async function asOwner<T>(fn: () => Promise<T>) {
  return actAs((await loadViewer(owner))!, fn)
}

async function itemRow(id: string) {
  const [row] = await admin<{ processed_at: Date | null; processed_as: string | null; processed_ref: string | null }[]>`
    select processed_at, processed_as, processed_ref from inbox_items where id = ${id}`
  return row
}

beforeAll(async () => {
  const [o] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (o?.id) {
    owner = o.id
  } else {
    owner = `test-process-owner-${run}`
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
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("inbox process", () => {
  it("makes one note when two clients process the same item at once", async () => {
    const item = await asOwner(() => inbox.capture.handler({ text: `Twice ${run}`, source: "app" }))
    const results = await asOwner(() =>
      Promise.allSettled([
        inbox.process.handler({ id: item.id, as: "note" }),
        inbox.process.handler({ id: item.id, as: "note" }),
      ]),
    )
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"])
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult
    expect(String(rejected.reason)).toContain("already processed")
    const notes = await admin`select id from notes_notes where owner_id = ${owner} and title = ${`Twice ${run}`}`
    expect(notes.length).toBe(1)
    expect(await itemRow(item.id)).toMatchObject({ processed_as: "note", processed_ref: notes[0]!.id })
  })

  it("makes one task when a task and a note are picked at once", async () => {
    const item = await asOwner(() => inbox.capture.handler({ text: `Either ${run}`, source: "app" }))
    const results = await asOwner(() =>
      Promise.allSettled([
        inbox.process.handler({ id: item.id, as: "task" }),
        inbox.process.handler({ id: item.id, as: "note" }),
      ]),
    )
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1)
    const [{ n }] = await admin<{ n: number }[]>`
      select (select count(*) from tasks_tasks where owner_id = ${owner} and title = ${`Either ${run}`})
           + (select count(*) from notes_notes where owner_id = ${owner} and title = ${`Either ${run}`}) as n`
    expect(Number(n)).toBe(1)
  })

  it("gives the item back when creating fails", async () => {
    const item = await asOwner(() => inbox.capture.handler({ text: `No link here ${run}`, source: "app" }))
    await expect(asOwner(() => inbox.process.handler({ id: item.id, as: "link" }))).rejects.toThrow(/no link/i)
    expect(await itemRow(item.id)).toMatchObject({ processed_at: null, processed_as: null, processed_ref: null })
    // …and it can still be processed afterwards.
    const done = await asOwner(() => inbox.process.handler({ id: item.id, as: "note" }))
    expect(done.outcome).toBe("note")
  })

  it("still refuses an item that was processed already", async () => {
    const item = await asOwner(() => inbox.capture.handler({ text: `Once ${run}`, source: "app" }))
    await asOwner(() => inbox.process.handler({ id: item.id, as: "note" }))
    await expect(asOwner(() => inbox.process.handler({ id: item.id, as: "task" }))).rejects.toThrow(/already processed/)
    const tasks = await admin`select id from tasks_tasks where owner_id = ${owner} and title = ${`Once ${run}`}`
    expect(tasks.length).toBe(0)
  })
})
