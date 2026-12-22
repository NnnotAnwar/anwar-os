// Text search inside files: RLS on files_text, the full-text search (accents,
// prefixes, ranking, snippets), personal documents kept out, and the
// background indexer end to end (upload → pending → read with the real pdf.js
// and Tesseract → found by search). Storage is mocked; the bytes are a small
// fixture. `pnpm test:db`.
import { execFileSync } from "node:child_process"
import { randomBytes, randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const fixture = new Uint8Array(readFileSync(join(process.cwd(), "src/modules/files/lib/__fixtures__/lease-scan.png")))
const storage = vi.hoisted(() => ({ objects: new Map<string, { bytes: Uint8Array; mime: string }>() }))
vi.mock("@/modules/files/lib/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/files/lib/s3")>()),
  storageConfigured: () => true,
  statObject: async (key: string) => {
    const o = storage.objects.get(key)
    return o ? { size: o.bytes.byteLength, mime: o.mime } : null
  },
  getObjectBytes: async (key: string) => storage.objects.get(key)?.bytes ?? null,
  putObject: async (key: string, bytes: Uint8Array, mime: string) => void storage.objects.set(key, { bytes, mime }),
  removeObjects: async (keys: string[]) => keys.forEach((k) => storage.objects.delete(k)),
}))

const { actions } = await import("@/modules/files/actions")
const { actAs, loadViewer } = await import("@/core/auth")
const { fileTextRunning } = await import("@/modules/files/text-index")
const { PERSONAL_REASON } = await import("@/modules/files/lib/text-search")
const { DOCUMENTS_FOLDER } = await import("@/modules/documents/schema")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-ftext-alice-${run}`
const bob = `test-ftext-bob-${run}`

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

const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)

/** A file row (no object) with text already extracted, as `owner`. */
async function seeded(owner: string, name: string, content: string, folderId: string | null = null) {
  return as(owner, async (sql) => {
    const [f] = await sql`
      insert into files_files (name, size_bytes, mime, storage_key, folder_id)
      values (${name}, 1000, 'application/pdf', ${`${owner}/${randomBytes(8).toString("hex")}`}, ${folderId})
      returning id`
    await sql`insert into files_text (file_id, status, method, content) values (${f!.id}, 'indexed', 'pdf', ${content})`
    return f!.id as string
  })
}

async function waitForIndexer() {
  for (let i = 0; i < 300 && fileTextRunning(); i++) await new Promise((r) => setTimeout(r, 100))
  expect(fileTextRunning()).toBe(false)
}

const textOf = async (id: string) =>
  (await admin`select status, method, reason, content from files_text where file_id = ${id}`)[0] as
    | { status: string; method: string | null; reason: string; content: string }
    | undefined

beforeAll(async () => {
  execFileSync(process.execPath, ["scripts/ocr-assets.mjs"], { stdio: "ignore" })
  await admin`
    insert into auth."user" (id, name, email, email_verified)
    values (${alice}, 'Alice', ${`${alice}@test.local`}, true),
           (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("files_text RLS", () => {
  let fileId = ""

  it("lets the owner add and read a file's text; owner_id defaults to the viewer", async () => {
    fileId = await seeded(alice, "lease.pdf", "Nájemní smlouva")
    const [row] = await as(alice, (sql) => sql`select owner_id, status from files_text where file_id = ${fileId}`)
    expect(row).toMatchObject({ owner_id: alice, status: "indexed" })
  })

  it("hides it from everyone else and refuses their changes", async () => {
    const result = await as(bob, async (sql) => ({
      seen: (await sql`select 1 from files_text where file_id = ${fileId}`).length,
      updated: (await sql`update files_text set content = 'mine' where file_id = ${fileId}`).count,
      deleted: (await sql`delete from files_text where file_id = ${fileId}`).count,
    }))
    expect(result).toEqual({ seen: 0, updated: 0, deleted: 0 })
    expect(await as(null, (sql) => sql`select 1 from files_text`)).toHaveLength(0)
  })

  it("refuses text rows for someone else's file", async () => {
    await as(alice, (sql) => sql`delete from files_text where file_id = ${fileId}`)
    expect(await pgError(as(bob, (sql) => sql`insert into files_text (file_id) values (${fileId})`))).toBe("42501")
    expect(await pgError(as(bob, (sql) => sql`insert into files_text (file_id, owner_id) values (${fileId}, ${alice})`))).toBe("42501")
    await as(alice, (sql) => sql`delete from files_files where id = ${fileId}`)
  })

  it("goes with its file", async () => {
    const id = await seeded(alice, "gone.pdf", "text")
    await as(alice, (sql) => sql`delete from files_files where id = ${id}`)
    expect(await textOf(id)).toBeUndefined()
  })

  it("only lets the app ask for whose files are waiting", async () => {
    expect(await pgError(as(alice, (sql) => sql`select app.files_text_pending_owners()`))).toBeNull()
    const [grant] = await admin`select has_function_privilege('public', 'app.files_text_pending_owners()', 'execute') as ok`
    expect(grant!.ok).toBe(false)
  })
})

describe("search by contents", () => {
  let lease = ""
  let invoice = ""
  let passport = ""
  let attached = ""

  beforeAll(async () => {
    lease = await seeded(
      alice,
      "scan_0042.pdf",
      "Pronajímatel a nájemce uzavírají tuto nájemní smlouvu o nájmu bytu v Praze. Nájemné činí 15 000 Kč měsíčně, splatné na účet IBAN CZ65 0800 0000 1920 0014 5399. Nájemní smlouva se uzavírá na dobu určitou.",
    )
    invoice = await seeded(alice, "invoice.pdf", "Faktura za elektřinu. Odkaz na nájemní smlouvu najdete v příloze. Договор аренды квартиры.")
    // A scan in Files → Documents, and a file attached to a document: never found by contents.
    const [docs] = await as(alice, (sql) => sql`insert into files_folders (name) values (${DOCUMENTS_FOLDER}) returning id`)
    const [inner] = await as(alice, (sql) => sql`insert into files_folders (name, parent_id) values ('2026', ${docs!.id}) returning id`)
    passport = await seeded(alice, "passport.jpg", "PASSPORT nájemní smlouva číslo 123456789", inner!.id)
    attached = await seeded(alice, "id-card.jpg", "Občanský průkaz nájemní smlouva")
    // Bob has the same words.
    await seeded(bob, "bob.pdf", "nájemní smlouva")
  })

  const search = (query: string) => asAlice(() => actions.search.handler({ query, limit: 30 }))

  it("finds files by the words inside them, accents and case aside, as prefixes", async () => {
    for (const query of ["NÁJEMNÍ", "najemni smlouv", "najem SMLOUV"]) {
      const ids = (await search(query)).map((r) => r.id)
      expect(ids).toContain(lease)
      expect(ids).toContain(invoice)
    }
    // No stemming: "smlouva" doesn't find "smlouvu" (the prefix "smlouv" finds both).
    const exact = (await search("najemni smlouva")).map((r) => r.id)
    expect(exact).toContain(lease)
    expect(exact).not.toContain(invoice)
    expect((await search("IBAN")).map((r) => r.id)).toEqual([lease])
    expect((await search("договор")).map((r) => r.id)).toEqual([invoice])
    expect((await search("елка")).length).toBe(0)
  })

  it("ranks the file that says it more often first, with a passage around the match", async () => {
    const results = await search("nájemní smlouva")
    expect(results[0]!.id).toBe(lease)
    const hit = results.find((r) => r.id === lease)!
    expect(hit.kind).toBe("file")
    expect(hit.contentSnippet).toMatch(/nájemní smlouv/i)
    expect(hit.contentSnippet!.length).toBeLessThan(220)
    const iban = (await search("IBAN")).find((r) => r.id === lease)!
    expect(iban.contentSnippet).toContain("IBAN CZ65 0800")
    expect(iban.contentSnippet!.startsWith("…")).toBe(true)
  })

  it("never finds personal documents by their contents, nor other people's files", async () => {
    await as(alice, async (sql) => {
      const [doc] = await sql`insert into documents_documents (name, kind, expires_on) values ('ID card', 'id_card', '2030-01-01') returning id`
      await sql`insert into documents_files (document_id, file_id) values (${doc!.id}, ${attached})`
    })
    const ids = (await search("nájemní smlouv")).map((r) => r.id)
    expect(ids).not.toContain(passport)
    expect(ids).not.toContain(attached)
    expect(ids).toHaveLength(2)
    // Attaching wiped the text that was there.
    expect(await textOf(attached)).toMatchObject({ status: "skipped", content: "", reason: PERSONAL_REASON })
    // The scan in Documents still finds itself by name.
    expect((await search("passport")).map((r) => r.id)).toEqual([passport])
  })

  it("puts a file found by name and by contents in once, with the passage", async () => {
    await as(alice, (sql) => sql`update files_files set description = 'IBAN for rent' where id = ${lease}`)
    const results = await search("IBAN")
    expect(results.filter((r) => r.id === lease)).toHaveLength(1)
    expect(results[0]!.contentSnippet).toContain("IBAN")
  })

  it("uses the GIN index", async () => {
    const plan = await admin.begin(async (sql) => {
      await sql`set local enable_seqscan = off`
      return sql`explain select file_id from files_text where app.files_text_tsv(content) @@ to_tsquery('app.files_text', 'najem:*')`
    })
    expect(plan.map((r) => r["QUERY PLAN"]).join("\n")).toContain("files_text_search_idx")
  })
})

describe("the indexer", () => {
  async function upload(name: string, bytes: Uint8Array, mime: string, folderId: string | null = null) {
    const key = `${alice}/${randomUUID()}`
    storage.objects.set(key, { bytes, mime })
    return asAlice(() => actions.confirmUpload.handler({ key, name, folderId }))
  }

  it("reads an uploaded scan in the background, and search finds it", { timeout: 60_000 }, async () => {
    const file = await upload("IMG_2041.png", fixture, "image/png")
    await waitForIndexer()
    const text = await textOf(file.id)
    expect(text).toMatchObject({ status: "indexed", method: "ocr" })
    expect(text!.content).toContain("Договор аренды квартиры")
    const state = await asAlice(() => actions.fileText.handler({ id: file.id }))
    expect(state).toMatchObject({ status: "indexed", method: "ocr", working: false })
    expect((await asAlice(() => actions.search.handler({ query: "договор аренды", limit: 30 }))).map((r) => r.id)).toContain(file.id)
  })

  it("reads files the server saves itself too (the expense bot's receipt photo)", { timeout: 60_000 }, async () => {
    const { saveBytes } = await import("@/modules/warranties/files")
    const saved = await asAlice(() => saveBytes({ name: "receipt.png", bytes: fixture, mime: "image/png" }))
    await waitForIndexer()
    expect(await textOf(saved.id)).toMatchObject({ status: "indexed", method: "ocr" })
  })

  it("skips scans uploaded into Documents without reading them, and types it can't read", { timeout: 60_000 }, async () => {
    const [docs] = await as(alice, (sql) => sql`select id from files_folders where name = ${DOCUMENTS_FOLDER} and parent_id is null`)
    const scan = await upload("passport.png", fixture, "image/png", docs!.id)
    const zip = await upload("photos.zip", new Uint8Array([80, 75, 3, 4]), "application/zip")
    await waitForIndexer()
    expect(await textOf(scan.id)).toMatchObject({ status: "skipped", reason: PERSONAL_REASON, content: "" })
    expect(await textOf(zip.id)).toMatchObject({ status: "skipped", reason: "This type of file isn't read" })
  })

  it("fails a file that is gone from storage, and Re-run reads it again", { timeout: 60_000 }, async () => {
    const file = await upload("lost.png", fixture, "image/png")
    // The object disappears before the indexer gets to it.
    const [row] = await admin`select storage_key from files_files where id = ${file.id}`
    await waitForIndexer()
    storage.objects.delete(row!.storage_key)
    await asAlice(() => actions.rerunFileText.handler({ id: file.id }))
    await waitForIndexer()
    expect(await textOf(file.id)).toMatchObject({ status: "failed", reason: "The file is missing from storage" })
    // Back in storage: Re-run.
    storage.objects.set(row!.storage_key, { bytes: fixture, mime: "image/png" })
    await asAlice(() => actions.rerunFileText.handler({ id: file.id }))
    await waitForIndexer()
    expect(await textOf(file.id)).toMatchObject({ status: "indexed", method: "ocr" })
  })

  it("moving a file into Documents wipes its text; moving it out reads it again", { timeout: 60_000 }, async () => {
    const file = await upload("contract.png", fixture, "image/png")
    await waitForIndexer()
    const [docs] = await as(alice, (sql) => sql`select id from files_folders where name = ${DOCUMENTS_FOLDER} and parent_id is null`)
    await asAlice(() => actions.move.handler({ kind: "file", id: file.id, folderId: docs!.id }))
    expect(await textOf(file.id)).toMatchObject({ status: "skipped", content: "", reason: PERSONAL_REASON })
    await asAlice(() => actions.move.handler({ kind: "file", id: file.id, folderId: null }))
    await waitForIndexer()
    expect(await textOf(file.id)).toMatchObject({ status: "indexed" })
  })

  it("renaming a folder to Documents wipes its files' text; renaming it back reads them again", { timeout: 60_000 }, async () => {
    const [docs] = await as(alice, (sql) => sql`select id from files_folders where name = ${DOCUMENTS_FOLDER} and parent_id is null`)
    const [scans] = await as(alice, (sql) => sql`insert into files_folders (name) values ('Scans') returning id`)
    const file = await upload("lease.png", fixture, "image/png", scans!.id)
    await waitForIndexer()
    expect(await textOf(file.id)).toMatchObject({ status: "indexed" })
    try {
      await asAlice(() => actions.renameFolder.handler({ id: docs!.id, name: "Old documents" }))
      await asAlice(() => actions.renameFolder.handler({ id: scans!.id, name: DOCUMENTS_FOLDER }))
      expect(await textOf(file.id)).toMatchObject({ status: "skipped", content: "", reason: PERSONAL_REASON })
      await asAlice(() => actions.renameFolder.handler({ id: scans!.id, name: "Scans" }))
      await waitForIndexer()
      expect(await textOf(file.id)).toMatchObject({ status: "indexed" })
    } finally {
      await asAlice(() => actions.renameFolder.handler({ id: docs!.id, name: DOCUMENTS_FOLDER }))
      await waitForIndexer()
    }
  })

  it("backfills files that were never read, and reports progress", { timeout: 60_000 }, async () => {
    const key = `${alice}/${randomUUID()}`
    storage.objects.set(key, { bytes: fixture, mime: "image/png" })
    const [old] = await as(alice, (sql) => sql`
      insert into files_files (name, size_bytes, mime, storage_key) values ('old-scan.png', ${fixture.byteLength}, 'image/png', ${key}) returning id`)
    const before = await asAlice(() => actions.textOverview.handler({}))
    expect(before.missing).toBe(1)
    const queued = await asAlice(() => actions.indexExistingFiles.handler({ retryFailed: true }))
    expect(queued.queued).toBe(1)
    await waitForIndexer()
    expect(await textOf(old!.id)).toMatchObject({ status: "indexed" })
    const after = await asAlice(() => actions.textOverview.handler({}))
    expect(after).toMatchObject({ missing: 0, pending: 0, running: false })
    expect(after.total).toBe(after.indexed + after.failed + after.skipped)
  })

  it("gives up on a file after a few tries (a run that died holding it)", async () => {
    const id = await seeded(alice, "crashes.pdf", "")
    await admin`update files_text set status = 'pending', attempts = 3, started_at = now() - interval '1 hour' where file_id = ${id}`
    const { queueFileText } = await import("@/modules/files/text-index")
    queueFileText()
    await new Promise((r) => setTimeout(r, 200))
    await waitForIndexer()
    expect(await textOf(id)).toMatchObject({ status: "failed", reason: "Gave up after 3 tries" })
  })
})
