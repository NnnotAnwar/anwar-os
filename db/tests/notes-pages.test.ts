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

async function insertFile(owner: string, mime = "image/png") {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values ('cover.png', 1234, ${mime}, ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

describe("cover", () => {
  it("links one of the owner's pictures and clears when the file is deleted", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "With a cover", body: "" }))
    const file = await insertFile(alice)
    await asUser(alice, () => actions.setCover.handler({ id, fileId: file }))
    expect((await asUser(alice, () => actions.get.handler({ id })))!.coverFileId).toBe(file)
    await as(alice, (sql) => sql`delete from files_files where id = ${file}`)
    expect((await asUser(alice, () => actions.get.handler({ id })))!.coverFileId).toBeNull()
  })

  it("can be removed", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "Cover off", body: "" }))
    const file = await insertFile(alice)
    await asUser(alice, () => actions.setCover.handler({ id, fileId: file }))
    await asUser(alice, () => actions.setCover.handler({ id, fileId: null }))
    expect((await asUser(alice, () => actions.get.handler({ id })))!.coverFileId).toBeNull()
  })

  it("must be a picture", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "PDF cover", body: "" }))
    const pdf = await insertFile(alice, "application/pdf")
    await expect(asUser(alice, () => actions.setCover.handler({ id, fileId: pdf }))).rejects.toThrow("picture")
  })

  it("can't point at someone else's file, even by a guessed id", async () => {
    const bobsFile = await insertFile(bob)
    const { id } = await asUser(alice, () => actions.create.handler({ title: "Sneaky", body: "" }))
    // The action can't see Bob's file at all…
    await expect(asUser(alice, () => actions.setCover.handler({ id, fileId: bobsFile }))).rejects.toThrow()
    // …and the table refuses it directly too (foreign-key checks skip RLS; the policy doesn't).
    expect(await pgError(as(alice, (sql) => sql`update notes_notes set cover_file_id = ${bobsFile} where id = ${id}`))).toBe("42501")
    expect(
      await pgError(as(alice, (sql) => sql`insert into notes_notes (title, cover_file_id) values ('forged', ${bobsFile})`)),
    ).toBe("42501")
  })

  it("doesn't stop other edits of a note with a cover", async () => {
    const { id } = await asUser(alice, () => actions.create.handler({ title: "Edit me", body: "" }))
    const file = await insertFile(alice)
    await asUser(alice, () => actions.setCover.handler({ id, fileId: file }))
    await asUser(alice, () => actions.update.handler({ id, title: "Edited", body: "- [ ] still fine" }))
    expect((await asUser(alice, () => actions.get.handler({ id })))!.title).toBe("Edited")
  })
})

describe("pages inside pages", () => {
  it("creates inside a page, lists the family and moves back out", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "Trip", body: "" }))
    const mid = await asUser(alice, () => actions.create.handler({ title: "Packing", body: "", parentId: top.id }))
    const leaf = await asUser(alice, () => actions.create.handler({ title: "Shoes", body: "", parentId: mid.id }))
    const family = await asUser(alice, () => actions.family.handler({ id: leaf.id }))
    expect(family.ancestors.map((p) => p.title)).toEqual(["Trip", "Packing"])
    expect((await asUser(alice, () => actions.family.handler({ id: top.id }))).children.map((p) => p.title)).toEqual(["Packing"])
    await asUser(alice, () => actions.move.handler({ id: leaf.id, parentId: null }))
    expect((await asUser(alice, () => actions.get.handler({ id: leaf.id })))!.parentId).toBeNull()
  })

  it("won't put a page inside itself or a page inside it", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "A", body: "" }))
    const child = await asUser(alice, () => actions.create.handler({ title: "B", body: "", parentId: top.id }))
    await expect(asUser(alice, () => actions.move.handler({ id: top.id, parentId: child.id }))).rejects.toThrow("inside itself")
    await expect(asUser(alice, () => actions.move.handler({ id: top.id, parentId: top.id }))).rejects.toThrow("inside itself")
    expect(await pgError(as(alice, (sql) => sql`update notes_notes set parent_id = id where id = ${top.id}`))).toBe("23514")
  })

  it("only nests inside the owner's own pages", async () => {
    const bobs = await asUser(bob, () => actions.create.handler({ title: "Bob's", body: "" }))
    // Through the action: a parent that isn't yours means the top level…
    const made = await asUser(alice, () => actions.create.handler({ title: "Lost", body: "", parentId: bobs.id }))
    expect((await asUser(alice, () => actions.get.handler({ id: made.id })))!.parentId).toBeNull()
    await expect(asUser(alice, () => actions.move.handler({ id: made.id, parentId: bobs.id }))).rejects.toThrow()
    // …and the table can't link it either (the parent link includes the owner).
    expect(await pgError(as(alice, (sql) => sql`update notes_notes set parent_id = ${bobs.id} where id = ${made.id}`))).toBe("23503")
    expect((await asUser(bob, () => actions.family.handler({ id: bobs.id }))).children).toEqual([])
  })

  it("deleting a page for good deletes the pages inside it", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "Gone", body: "" }))
    const child = await asUser(alice, () => actions.create.handler({ title: "Gone too", body: "", parentId: top.id }))
    await as(alice, (sql) => sql`delete from notes_notes where id = ${top.id}`)
    expect(await asUser(alice, () => actions.get.handler({ id: child.id }))).toBeNull()
  })
})

describe("trash", () => {
  const titles = (notes: { title: string }[]) => notes.map((n) => n.title)
  const live = async (user: string) => titles(await asUser(user, () => actions.list.handler({ limit: 200 })))

  it("takes the pages inside along, and restore brings that set back", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "Bin top", body: "" }))
    const mid = await asUser(alice, () => actions.create.handler({ title: "Bin mid", body: "", parentId: top.id }))
    await asUser(alice, () => actions.create.handler({ title: "Bin leaf", body: "", parentId: mid.id }))
    await asUser(alice, () => actions.delete.handler({ id: top.id }))

    expect(await live(alice)).not.toContain("Bin leaf")
    expect(await asUser(alice, () => actions.get.handler({ id: mid.id }))).toBeNull()
    const trash = await asUser(alice, () => actions.trash.handler(undefined))
    const entry = trash.find((t) => t.id === top.id)!
    expect(entry.pagesInside).toBe(2)
    // Pages that went along aren't listed on their own.
    expect(trash.some((t) => t.id === mid.id)).toBe(false)

    await asUser(alice, () => actions.restore.handler({ id: top.id }))
    expect(await live(alice)).toEqual(expect.arrayContaining(["Bin top", "Bin mid", "Bin leaf"]))
    expect((await asUser(alice, () => actions.get.handler({ id: mid.id })))!.parentId).toBe(top.id)
  })

  it("keeps a page trashed earlier in the trash when its parent comes back", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "Keep top", body: "" }))
    const early = await asUser(alice, () => actions.create.handler({ title: "Trashed first", body: "", parentId: top.id }))
    await asUser(alice, () => actions.delete.handler({ id: early.id }))
    await asUser(alice, () => actions.delete.handler({ id: top.id }))
    await asUser(alice, () => actions.restore.handler({ id: top.id }))
    expect(await asUser(alice, () => actions.get.handler({ id: early.id }))).toBeNull()
    expect((await asUser(alice, () => actions.trash.handler(undefined))).some((t) => t.id === early.id)).toBe(true)
  })

  it("restores a page on its own at the top level while its parent stays in the trash", async () => {
    const top = await asUser(alice, () => actions.create.handler({ title: "Parent stays", body: "" }))
    const child = await asUser(alice, () => actions.create.handler({ title: "Child alone", body: "", parentId: top.id }))
    await asUser(alice, () => actions.delete.handler({ id: child.id }))
    await asUser(alice, () => actions.delete.handler({ id: top.id }))
    await asUser(alice, () => actions.restore.handler({ id: child.id }))
    const back = await asUser(alice, () => actions.get.handler({ id: child.id }))
    expect(back!.parentId).toBeNull()
  })

  it("won't edit, move into or nest under a note in the trash", async () => {
    const binned = await asUser(alice, () => actions.create.handler({ title: "Binned", body: "" }))
    const other = await asUser(alice, () => actions.create.handler({ title: "Other", body: "" }))
    await asUser(alice, () => actions.delete.handler({ id: binned.id }))
    await expect(asUser(alice, () => actions.update.handler({ id: binned.id, title: "x", body: "" }))).rejects.toThrow("Note not found")
    await expect(asUser(alice, () => actions.move.handler({ id: other.id, parentId: binned.id }))).rejects.toThrow()
    const made = await asUser(alice, () => actions.create.handler({ title: "Orphan", body: "", parentId: binned.id }))
    expect((await asUser(alice, () => actions.get.handler({ id: made.id })))!.parentId).toBeNull()
  })

  it("deletes for good only from the trash, and only the owner's", async () => {
    const note = await asUser(alice, () => actions.create.handler({ title: "Purge me", body: "" }))
    await expect(asUser(alice, () => actions.purge.handler({ id: note.id }))).rejects.toThrow("isn't in the trash")
    await asUser(alice, () => actions.delete.handler({ id: note.id }))
    await expect(asUser(bob, () => actions.purge.handler({ id: note.id }))).rejects.toThrow()
    await expect(asUser(bob, () => actions.restore.handler({ id: note.id }))).rejects.toThrow()
    expect(await asUser(bob, () => actions.trash.handler(undefined))).toEqual([])
    await asUser(alice, () => actions.purge.handler({ id: note.id }))
    const [row] = await admin`select 1 from notes_notes where id = ${note.id}`
    expect(row).toBeUndefined()
  })

  it("empties the trash", async () => {
    const note = await asUser(bob, () => actions.create.handler({ title: "Bob's bin", body: "" }))
    await asUser(bob, () => actions.delete.handler({ id: note.id }))
    expect((await asUser(bob, () => actions.emptyTrash.handler(undefined))).deleted).toBe(1)
    expect(await asUser(bob, () => actions.trash.handler(undefined))).toEqual([])
  })

  it("takes a published note off /writing while it's in the trash", async () => {
    const [site] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
    let owner = site?.id ?? null
    const made = !owner
    if (!owner) {
      owner = `test-notes-pages-owner-${run}`
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    try {
      const slug = `trash-${run}`
      const [note] = await as(owner, (sql) => sql<{ id: string }[]>`
        insert into notes_notes (title, is_public, slug, published_at)
        values (${`published ${run}`}, true, ${slug}, now()) returning id`)
      const visible = async () => (await as(null, (sql) => sql`select id from notes_notes where slug = ${slug}`)).length
      expect(await visible()).toBe(1)
      await asUser(owner, () => actions.delete.handler({ id: note!.id }))
      expect(await visible()).toBe(0)
      await asUser(owner, () => actions.restore.handler({ id: note!.id }))
      expect(await visible()).toBe(1)
      await admin`delete from notes_notes where id = ${note!.id}`
    } finally {
      if (made) await admin`delete from auth."user" where id = ${owner}`
    }
  })
})
