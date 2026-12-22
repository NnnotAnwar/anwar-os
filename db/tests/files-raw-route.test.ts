// /app/files/file/<id>/raw: Files is an owner-only module, and a route handler
// skips the app's module gate, so the route checks the role itself.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

const { actAs, loadViewer } = await import("@/core/auth")
const { GET } = await import("@/modules/files/routes/raw")
const { NextRequest } = await import("next/server")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
const bob = `test-files-raw-bob-${run}`
let fileId = ""

beforeAll(async () => {
  await admin`insert into auth."user" (id, name, email, email_verified) values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
  const [file] = await app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${bob}, true)`
    return sql`
      insert into files_files (name, size_bytes, mime, storage_key)
      values ('own.pdf', 10, 'application/pdf', ${`${bob}/${run}`})
      returning id`
  })
  fileId = file!.id
})

afterAll(async () => {
  await admin`delete from auth."user" where id = ${bob}`
  await Promise.all([admin.end(), app.end()])
})

describe("GET /app/files/file/<id>/raw", () => {
  it("is not found for a role without Files, even for their own row", async () => {
    const viewer = (await loadViewer(bob))!
    const response = await actAs(viewer, () =>
      GET(new NextRequest(`http://localhost/app/files/file/${fileId}/raw`), {
        params: Promise.resolve({ id: fileId }),
      } as Parameters<typeof GET>[1]),
    )
    expect(response.status).toBe(404)
  })
})
