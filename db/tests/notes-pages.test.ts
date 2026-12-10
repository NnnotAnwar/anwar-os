// Notes as pages: the emoji icon, the cover picture, pages inside pages and the
// trash. RLS on the new columns and the module actions that use them.
// `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actions } = await import("@/modules/notes/actions")
const { noteIconInput } = await import("@/modules/notes/schema")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-notes-pages-alice-${run}`
const bob = `test-notes-pages-bob-${run}`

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

const asUser = async <T>(id: string, fn: () => Promise<T>) => actAs((await loadViewer(id))!, fn)

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await admin.end()
  await app.end()
})

describe("icon", () => {
  it("is set and removed through the action, and listed with the note", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "Groceries", body: "" }))
    await asUser(alice, () => actions.setIcon.handler({ id, icon: "🛒" }))
    const [listed] = (await asUser(alice, () => actions.list.handler({ limit: 10 }))).filter((n) => n.id === id)
    expect(listed!.icon).toBe("🛒")
    await asUser(alice, () => actions.setIcon.handler({ id, icon: "" }))
    expect((await asUser(alice, () => actions.get.handler({ id })))!.icon).toBe("")
  })

  it("accepts one emoji only (the input every caller parses with)", async () => {
    const id = crypto.randomUUID()
    for (const icon of ["ab", "🛒🛒", "🛒 x", "1"]) expect(noteIconInput.safeParse({ id, icon }).success).toBe(false)
    // Flags, skin tones and joined sequences are one emoji each.
    const { id: noteId } = await asUser(alice, () => actions.create.handler({ title: "x", body: "" }))
    for (const icon of ["🇰🇿", "👍🏽", "👩‍💻", "❤️", "1️⃣", ""]) {
      const parsed = noteIconInput.parse({ id: noteId, icon })
      await asUser(alice, () => actions.setIcon.handler(parsed))
    }
  })

  it("can't be set on someone else's note", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "mine", body: "" }))
    await expect(asUser(bob, () => actions.setIcon.handler({ id, icon: "🐛" }))).rejects.toThrow("Note not found")
    const rows = await as(bob, (sql) => sql`update notes_notes set icon = '🐛' where id = ${id} returning id`)
    expect(rows).toHaveLength(0)
  })

  it("is kept short by the table too", async () => {
    const code = await pgError(as(alice, (sql) => sql`insert into notes_notes (title, icon) values ('long', ${"x".repeat(17)})`))
    expect(code).toBe("23514")
  })
})
