// What a file is attached to elsewhere (files.attachments), for the delete
// question, and the deletes reporting what they took the file off. Storage is
// mocked. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const removed = vi.hoisted(() => [] as string[])
vi.mock("@/modules/files/lib/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/files/lib/s3")>()),
  removeObjects: async (keys: string[]) => void removed.push(...keys),
}))

const { actions } = await import("@/modules/files/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-fattach-alice-${run}`
const bob = `test-fattach-bob-${run}`

function as<T>(viewer: string, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${viewer}, true)`
    return fn(sql)
  }) as Promise<T>
}
const asUser = async <T>(id: string, fn: () => Promise<T>) => actAs((await loadViewer(id))!, fn)

async function file(owner: string, name: string, folderId: string | null = null) {
  const [f] = await as(owner, (sql) => sql`
    insert into files_files (name, size_bytes, mime, storage_key, folder_id)
    values (${name}, 1000, 'application/pdf', ${`${owner}/${randomBytes(8).toString("hex")}`}, ${folderId})
    returning id`)
  return f!.id as string
}

let folder = ""
let payslip = "" // in a subfolder: tax paper + warranty
let ticket = "" // top level: trip file + trip cover
let loose = "" // used nowhere
let bobFile = ""

beforeAll(async () => {
  await admin`
    insert into auth."user" (id, name, email, email_verified, role)
    values (${alice}, 'Alice', ${`${alice}@test.local`}, true, 'owner'),
           (${bob}, 'Bob', ${`${bob}@test.local`}, true, 'owner')`
  const [root] = await as(alice, (sql) => sql`insert into files_folders (name) values ('Papers') returning id`)
  folder = root!.id
  const [sub] = await as(alice, (sql) => sql`insert into files_folders (name, parent_id) values ('2025', ${folder}) returning id`)
  payslip = await file(alice, "payslip.pdf", sub!.id)
  ticket = await file(alice, "ticket.pdf")
  loose = await file(alice, "loose.pdf")
  bobFile = await file(bob, "bob.pdf")

  await as(alice, async (sql) => {
    const [year] = await sql`insert into tax_years (year) values (2025) returning id`
    const [item] = await sql`insert into tax_items (year_id, title) values (${year!.id}, 'Payslips') returning id`
    await sql`insert into tax_item_files (item_id, file_id) values (${item!.id}, ${payslip})`
    const [w] = await sql`insert into warranties_items (name, purchased_on, ends_on) values ('Dishwasher', '2025-01-01', '2027-01-01') returning id`
    await sql`insert into warranties_files (item_id, file_id) values (${w!.id}, ${payslip})`
    const [trip] = await sql`
      insert into trips_trips (name, starts_on, ends_on, budget_tag, cover_file_id)
      values ('Lisbon', '2030-05-01', '2030-05-05', ${`lisbon-${run}`}, ${ticket}) returning id`
    await sql`insert into trips_files (trip_id, file_id) values (${trip!.id}, ${ticket})`
  })
  await as(bob, async (sql) => {
    const [w] = await sql`insert into warranties_items (name, purchased_on, ends_on) values ('Bob kettle', '2025-01-01', '2027-01-01') returning id`
    await sql`insert into warranties_files (item_id, file_id) values (${w!.id}, ${bobFile})`
  })
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

const labels = (list: { label: string }[]) => list.map((a) => a.label).sort()

describe("files.attachments", () => {
  it("names every place a file is used, by file", async () => {
    const found = await asUser(alice, () => actions.attachments.handler({ fileIds: [payslip, ticket, loose], folderIds: [] }))
    expect(found).toHaveLength(4)
    expect(found).toEqual(
      expect.arrayContaining([
        { fileId: payslip, label: "Tax 2025 · Payslips" },
        { fileId: payslip, label: "Warranty · Dishwasher" },
        { fileId: ticket, label: "Trip · Lisbon" },
        { fileId: ticket, label: "Trip cover · Lisbon" },
      ]),
    )
    expect(await asUser(alice, () => actions.attachments.handler({ fileIds: [loose], folderIds: [] }))).toEqual([])
  })

  it("counts the files inside a folder, subfolders included", async () => {
    const found = await asUser(alice, () => actions.attachments.handler({ fileIds: [], folderIds: [folder] }))
    expect(labels(found)).toEqual(["Tax 2025 · Payslips", "Warranty · Dishwasher"])
  })

  it("never shows another user's files or attachments", async () => {
    expect(await asUser(bob, () => actions.attachments.handler({ fileIds: [payslip], folderIds: [folder] }))).toEqual([])
    expect(await asUser(alice, () => actions.attachments.handler({ fileIds: [bobFile], folderIds: [] }))).toEqual([])
  })
})

describe("deletes say what they detached", () => {
  it("deleteFile returns the places the file left", async () => {
    const { detachedFrom } = await asUser(alice, () => actions.deleteFile.handler({ id: ticket }))
    expect(detachedFrom.sort()).toEqual(["Trip · Lisbon", "Trip cover · Lisbon"].sort())
    const [trip] = await admin`select cover_file_id from trips_trips where owner_id = ${alice}`
    expect(trip!.cover_file_id).toBeNull()
    expect(await asUser(alice, () => actions.deleteFile.handler({ id: loose }))).toEqual({ detachedFrom: [] })
  })

  it("deleteFile of someone else's file deletes and reports nothing", async () => {
    expect(await asUser(alice, () => actions.deleteFile.handler({ id: bobFile }))).toEqual({ detachedFrom: [] })
    expect(await admin`select 1 from files_files where id = ${bobFile}`).toHaveLength(1)
  })

  it("deleteFolder reports the attachments of everything inside", async () => {
    const result = await asUser(alice, () => actions.deleteFolder.handler({ id: folder }))
    expect(result.files).toBe(1)
    expect(result.detachedFrom.sort()).toEqual(["Tax 2025 · Payslips", "Warranty · Dishwasher"])
    expect(await admin`select 1 from tax_item_files where file_id = ${payslip}`).toHaveLength(0)
  })
})
