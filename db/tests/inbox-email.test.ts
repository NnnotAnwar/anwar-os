// Email → Inbox: `pnpm test:db`. The signed endpoint the Cloudflare Email
// Worker posts to (/api/inbound/email) end to end, with object storage faked:
// signature, replay and expiry, the sender allow-list and DMARC re-check,
// size limits, rate limits, HTML stripping, attachments through Files (folder,
// keys, rows, links), idempotency per Message-ID, invites, plus addressing,
// and RLS on inbox_files.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/lib/signed-request"

const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))

// Object storage: an in-memory bucket.
const bucket = vi.hoisted(() => ({ on: true, objects: new Map<string, { bytes: Uint8Array; mime: string }>(), removed: [] as string[] }))
vi.mock("@/modules/files/lib/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/files/lib/s3")>()),
  storageConfigured: () => bucket.on,
  putObject: async (key: string, bytes: Uint8Array, mime: string) => {
    bucket.objects.set(key, { bytes, mime })
  },
  removeObjects: async (keys: string[]) => {
    for (const k of keys) bucket.objects.delete(k)
    bucket.removed.push(...keys)
  },
}))

// Built from parts so secret scanners don't mistake it for a real key.
const SECRET = ["inbound", "email", "test", randomBytes(16).toString("hex")].join("-")
process.env.INBOUND_EMAIL_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const run = randomBytes(4).toString("hex")
const OWNER_ADDRESS = `owner-${run}@mail.example`
process.env.INBOUND_EMAIL_ALLOWED_SENDERS = `${OWNER_ADDRESS}, second-${run}@mail.example`

const api = await import("@/modules/inbox/email-api")
const { allowedSenders, emailItemId } = await import("@/modules/inbox/email")
const { actions: inbox } = await import("@/modules/inbox/actions")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const bob = `test-email-bob-${run}`
let owner = ""
let createdOwner = false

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

beforeAll(async () => {
  const [o] = await admin<{ id: string | null }[]>`select app.site_owner_id() as id`
  if (o?.id) {
    owner = o.id
  } else {
    owner = `test-email-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  await admin`insert into auth."user" (id, name, email, email_verified) values (${bob}, 'Bob', ${`${bob}@test.local`}, true)`
})

afterAll(async () => {
  await admin`delete from inbox_items where owner_id = ${owner} and text like ${`%${run}%`}`
  await admin`delete from tasks_tasks where owner_id = ${owner} and title like ${`%${run}%`}`
  await admin`delete from files_files where owner_id = ${owner} and description like ${`%${run}%`}`
  // The Inbox → Email folders, if nothing else is in them.
  for (const name of ["Email", "Inbox"]) {
    await admin`
      delete from files_folders d where d.owner_id = ${owner} and d.name = ${name}
        and not exists (select 1 from files_files f where f.folder_id = d.id)
        and not exists (select 1 from files_folders c where c.parent_id = d.id)`
  }
  await admin`delete from auth.rate_limit where key like 'inbound-email:%'`
  await admin`delete from auth."user" where id = ${bob}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

beforeEach(async () => {
  bucket.on = true
  // Each test starts with fresh limits.
  await admin`delete from auth.rate_limit where key like 'inbound-email:%'`
})

type Json = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PATH = "/api/inbound/email"

function request(body: unknown, opts: { secret?: string | null; headers?: Record<string, string>; raw?: string; timestamp?: string } = {}) {
  const raw = opts.raw ?? JSON.stringify(body)
  const secret = opts.secret === undefined ? SECRET : opts.secret
  const signed = secret ? signedHeaders(secret, { method: "POST", path: PATH, body: raw, timestamp: opts.timestamp }, api.INBOUND_EMAIL_HEADERS) : {}
  return new Request(`http://127.0.0.1:3303${PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...signed, ...opts.headers },
    body: raw,
  })
}

async function post(body: unknown, opts?: Parameters<typeof request>[1]) {
  const response = await api.inboundEmailPOST(request(body, opts))
  return { status: response.status, json: (await response.json()) as Json }
}

const b64 = (s: string | Uint8Array) => Buffer.from(s).toString("base64")
const PDF = b64(`%PDF-1.7\nhello ${run}\n`)
const PNG = b64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]))

function email(overrides: Record<string, unknown> = {}) {
  return {
    v: 1,
    to: "inbox@anwar-os.example",
    from: { name: "Owner", address: OWNER_ADDRESS },
    auth: { dmarc: "pass", dkimAligned: true },
    size: 4096,
    subject: `Fwd: Invoice ${run}`,
    messageId: `<${randomBytes(8).toString("hex")}@mail.example>`,
    text: `Please pay by Friday.\n\n-- \nOwner\n\nOn Mon, 21 Dec 2026 Jane wrote:\n> earlier ${run}`,
    html: null,
    attachments: [],
    ...overrides,
  }
}

async function itemRow(id: string) {
  const [row] = await admin<{ text: string; url: string | null; source: string; processed_as: string | null; processed_ref: string | null }[]>`
    select text, url, source, processed_as, processed_ref from inbox_items where id = ${id}`
  return row
}

async function linkedFiles(id: string) {
  return admin<{ name: string; mime: string; size_bytes: number; storage_key: string; folder: string; parent: string | null; tags: string[] }[]>`
    select f.name, f.mime, f.size_bytes::int as size_bytes, f.storage_key, d.name as folder, p.name as parent, f.tags
    from inbox_files l
    join files_files f on f.id = l.file_id
    left join files_folders d on d.id = f.folder_id
    left join files_folders p on p.id = d.parent_id
    where l.item_id = ${id}
    order by f.name`
}

describe("signature", () => {
  it("answers 404 while INBOUND_EMAIL_SECRET is unset", async () => {
    delete process.env.INBOUND_EMAIL_SECRET
    try {
      expect((await post(email())).status).toBe(404)
    } finally {
      process.env.INBOUND_EMAIL_SECRET = SECRET
    }
    expect(connection).toHaveBeenCalled()
  })

  it("refuses unsigned, wrongly signed, stale and replayed requests", async () => {
    expect((await post(email(), { secret: null })).status).toBe(401)
    expect((await post(email(), { secret: ["other", "secret", "x".repeat(40)].join("-") })).status).toBe(401)
    const stale = String(Math.floor(Date.now() / 1000) - 120)
    expect((await post(email(), { timestamp: stale })).status).toBe(401)

    const once = request(email())
    const again = once.clone()
    expect((await api.inboundEmailPOST(once)).status).toBe(200)
    expect((await api.inboundEmailPOST(again)).status).toBe(401)
  })

  it("refuses a body over the limit before reading it", async () => {
    const response = await api.inboundEmailPOST(request(email(), { headers: { "content-length": String(64 * 1024 * 1024) } }))
    expect(response.status).toBe(413)
  })

  it("rate-limits by client address before checking anything", async () => {
    const headers = { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200) + 1}` }
    for (let i = 0; i < 30; i++) expect((await post(email(), { secret: null, headers })).status).toBe(401)
    const limited = await api.inboundEmailPOST(request(email(), { headers }))
    expect(limited.status).toBe(429)
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/)
  })
})

describe("checks again what the Worker checked", () => {
  it("refuses senders off the allow-list and stores nothing", async () => {
    const message = email({ from: { name: "Mallory", address: "mallory@evil.example" } })
    const { status, json } = await post(message)
    expect(status).toBe(403)
    expect(json.error).toBe("sender_not_allowed")
    expect(await itemRow(emailItemId(owner, message.messageId as string))).toBeUndefined()
  })

  it("refuses mail whose domain didn't vouch for it", async () => {
    const { status, json } = await post(email({ auth: { dmarc: "fail", dkimAligned: false } }))
    expect(status).toBe(403)
    expect(json.error).toBe("not_authenticated")
    // An aligned DKIM pass is enough without a DMARC record.
    expect((await post(email({ auth: { dmarc: "none", dkimAligned: true } }))).status).toBe(200)
  })

  it("refuses emails over 10 MB and malformed payloads", async () => {
    expect((await post(email({ size: 10 * 1024 * 1024 + 1 }))).status).toBe(413)
    expect((await post({ ...email(), v: 2 })).status).toBe(400)
    expect((await post(email({ attachments: [{ filename: "a.pdf", mimeType: "application/pdf", content: "not base64!" }] }))).status).toBe(400)
  })

  it("falls back to the owner's account email when no list is set", async () => {
    const saved = process.env.INBOUND_EMAIL_ALLOWED_SENDERS
    delete process.env.INBOUND_EMAIL_ALLOWED_SENDERS
    try {
      expect(allowedSenders({ email: "Me@Example.com" })).toEqual(["me@example.com"])
      expect(allowedSenders({ email: null })).toEqual([])
    } finally {
      process.env.INBOUND_EMAIL_ALLOWED_SENDERS = saved
    }
  })
})

describe("what lands in the Inbox", () => {
  it("stores the subject and the cleaned plain-text body as an email item", async () => {
    const message = email()
    const { status, json } = await post(message)
    expect(status).toBe(200)
    expect(json).toEqual({ id: emailItemId(owner, message.messageId as string), duplicate: false, attachments: 0, filedAs: null })
    const row = await itemRow(json.id)
    expect(row).toMatchObject({ source: "email", url: null, processed_as: null })
    expect(row!.text).toBe(`Invoice ${run}\n\nPlease pay by Friday.\n\n(Quoted replies and signature left out.)`)
  })

  it("turns an HTML-only email into text, never keeping markup", async () => {
    const html = `<html><head><style>.x{}</style></head><body><script>alert("${run}")</script><p>Hello <b>there</b> <img src=x onerror=alert(1)></p><p>&lt;i&gt;literal&lt;/i&gt;</p></body></html>`
    const { json } = await post(email({ subject: `News ${run}`, text: null, html }))
    const row = await itemRow(json.id)
    expect(row!.text).toBe(`News ${run}\n\nHello there\n\n<i>literal</i>`)
    expect(row!.text).not.toMatch(/alert|<script|onerror|<p>/)
  })

  it("keeps the one link of a link share as the item's link", async () => {
    const { json } = await post(email({ subject: `Watch ${run}`, text: "https://video.example/watch?v=42" }))
    expect(await itemRow(json.id)).toMatchObject({ text: `Watch ${run}`, url: "https://video.example/watch?v=42" })
  })

  it("lands once per Message-ID", async () => {
    const message = email()
    const first = await post(message)
    const second = await post(message)
    expect(second.json).toEqual({ ...first.json, duplicate: true, attachments: 0 })
    const [{ n }] = await admin<{ n: number }[]>`select count(*)::int as n from inbox_items where id = ${first.json.id}`
    expect(n).toBe(1)
  })

  it("still lands once after the item was processed", async () => {
    const message = email({ to: "inbox+note@anwar-os.example" })
    const first = await post(message)
    expect(first.json.filedAs).toBe("note")
    const again = await post({ ...message, to: "inbox@anwar-os.example" })
    expect(again.json).toEqual({ id: first.json.id, duplicate: true, attachments: 0, filedAs: null })
    expect(await itemRow(first.json.id)).toMatchObject({ processed_as: "note" })
  })
})

describe("attachments", () => {
  it("stores PDFs and photos in Files → Inbox → Email and links them; skips the rest", async () => {
    const before = bucket.objects.size
    const message = email({
      subject: `Scans ${run}`,
      attachments: [
        { filename: "invoice.pdf", mimeType: "application/pdf", content: PDF },
        { filename: "photo.png", mimeType: "image/png", content: PNG },
        { filename: "logo.png", mimeType: "image/png", related: true, content: PNG },
        { filename: "archive.zip", mimeType: "application/zip", content: b64("PK\u0003\u0004zip") },
        { filename: "fake.pdf", mimeType: "application/pdf", content: b64("MZ not a pdf") },
      ],
    })
    const { status, json } = await post(message)
    expect(status).toBe(200)
    expect(json.attachments).toBe(2)
    expect(bucket.objects.size).toBe(before + 2)

    const files = await linkedFiles(json.id)
    expect(files.map((f) => [f.name, f.mime, f.folder, f.parent])).toEqual([
      ["invoice.pdf", "application/pdf", "Email", "Inbox"],
      ["photo.png", "image/png", "Email", "Inbox"],
    ])
    for (const f of files) {
      expect(f.storage_key.startsWith(`${owner}/`)).toBe(true)
      expect(f.tags).toEqual(["email"])
      expect(bucket.objects.get(f.storage_key)?.bytes.byteLength).toBe(f.size_bytes)
    }
    expect(Buffer.from(bucket.objects.get(files[0]!.storage_key)!.bytes).toString()).toBe(`%PDF-1.7\nhello ${run}\n`)

    // Queued for reading like an upload, so search finds them by their text.
    const [{ queued }] = await admin<{ queued: number }[]>`
      select count(*)::int as queued from files_text t join inbox_files l on l.file_id = t.file_id where l.item_id = ${json.id}`
    expect(queued).toBe(2)

    const text = (await itemRow(json.id))!.text
    expect(text).toContain("📎 Not saved: archive.zip")
    expect(text).toContain("📎 Not saved: fake.pdf")
    expect(text).not.toContain("logo.png")

    // The inbox lists the item with its files.
    const viewer = (await loadViewer(owner))!
    const listed = await actAs(viewer, () => inbox.list.handler({ processed: false, limit: 500 }))
    expect(listed.find((i) => i.id === json.id)?.files.map((f) => f.name)).toEqual(["invoice.pdf", "photo.png"])

    // A second email reuses the same folders.
    const again = await post(email({ attachments: [{ filename: "two.pdf", mimeType: "application/pdf", content: PDF }] }))
    const [second] = await linkedFiles(again.json.id)
    expect(second).toMatchObject({ folder: "Email", parent: "Inbox" })
    const [{ n }] = await admin<{ n: number }[]>`
      select count(*)::int as n from files_folders where owner_id = ${owner} and name = 'Inbox' and parent_id is null`
    expect(n).toBe(1)
  })

  it("says so instead of storing when file storage is off", async () => {
    bucket.on = false
    const before = bucket.objects.size
    const { json } = await post(email({ attachments: [{ filename: "invoice.pdf", mimeType: "application/pdf", content: PDF }] }))
    expect(json.attachments).toBe(0)
    expect(bucket.objects.size).toBe(before)
    expect((await itemRow(json.id))!.text).toContain("1 attachment wasn't saved: file storage is off.")
    expect(await linkedFiles(json.id)).toEqual([])
  })

  it("puts an invite's event first, so the Event button files it", async () => {
    const ics = ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", `UID:${run}@x`, "SUMMARY:Team sync", "DTSTART:20270113T130000Z", "DTEND:20270113T140000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n")
    const { json } = await post(email({ subject: `Invitation: Team sync ${run}`, attachments: [{ filename: "invite.ics", mimeType: "text/calendar; method=REQUEST", content: b64(ics) }] }))
    const text = (await itemRow(json.id))!.text
    expect(text.split("\n")[0]).toMatch(/^Team sync 2027-01-13 \d{2}:\d{2}-\d{2}:\d{2}$/)
    expect((await linkedFiles(json.id)).map((f) => f.mime)).toEqual(["text/calendar"])

    const viewer = (await loadViewer(owner))!
    const result = await actAs(viewer, () => inbox.process.handler({ id: json.id, as: "event" }))
    expect(result.title).toBe("Team sync")
    const [event] = await admin<{ title: string; notes: string }[]>`select title, notes from calendar_events where id = ${result.ref}`
    expect(event!.title).toBe("Team sync")
    expect(event!.notes).toContain(`/app/files/file/`)
    await admin`delete from calendar_events where id = ${result.ref}`
  })

  it("files inbox+task@ mail as a task straight away, linking its attachments", async () => {
    const { json } = await post(
      email({
        to: "inbox+task@anwar-os.example",
        subject: `Renew passport ${run}`,
        attachments: [{ filename: "form.pdf", mimeType: "application/pdf", content: PDF }],
      }),
    )
    expect(json.filedAs).toBe("task")
    const row = await itemRow(json.id)
    expect(row).toMatchObject({ processed_as: "task" })
    const [task] = await admin<{ title: string; notes: string }[]>`select title, notes from tasks_tasks where id = ${row!.processed_ref}`
    expect(task!.title).toBe(`Renew passport ${run}`)
    expect(task!.notes).toMatch(/Attachments:\n- form\.pdf: http.*\/app\/files\/file\/[0-9a-f-]{36}/)
  })
})

describe("RLS on inbox_files", () => {
  it("keeps links private and never lets anyone join someone else's item or file", async () => {
    const { json } = await post(email({ attachments: [{ filename: "private.pdf", mimeType: "application/pdf", content: PDF }] }))
    const [link] = await admin<{ file_id: string }[]>`select file_id from inbox_files where item_id = ${json.id}`

    const seen = await as(bob, (sql) => sql`select count(*)::int as n from inbox_files where item_id = ${json.id}`)
    expect(seen[0]!.n).toBe(0)
    const removed = await as(bob, (sql) => sql`delete from inbox_files where item_id = ${json.id}`)
    expect(removed.count).toBe(0)

    // Bob's own item, the owner's file: refused (and the other way round).
    const [mine] = await as(bob, (sql) => sql`insert into inbox_items (text) values (${`bob ${run}`}) returning id`)
    expect(await pgError(as(bob, (sql) => sql`insert into inbox_files (item_id, file_id) values (${mine!.id}, ${link!.file_id})`))).toBe("42501")
    const [bobFile] = await as(bob, (sql) => sql`
      insert into files_files (name, size_bytes, mime, storage_key) values ('b.pdf', 1, 'application/pdf', ${`${bob}/${run}`}) returning id`)
    expect(await pgError(as(bob, (sql) => sql`insert into inbox_files (item_id, file_id) values (${json.id}, ${bobFile!.id})`))).toBe("42501")
    expect(await pgError(as(null, (sql) => sql`insert into inbox_files (item_id, file_id) values (${json.id}, ${link!.file_id})`))).toBe("42501")

    // Deleting the file removes the link; deleting the item leaves the file.
    await admin`delete from inbox_items where id = ${json.id}`
    const [{ n }] = await admin<{ n: number }[]>`select count(*)::int as n from files_files where id = ${link!.file_id}`
    expect(n).toBe(1)
  })
})
