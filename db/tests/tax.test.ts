// Tax: RLS on tax_years, tax_items and tax_item_files (including the file
// link: a guessed id of someone else's file is refused), the module actions
// (start a year, answer the questions, papers, files), the year's money read
// through Budget's actions, and the reminder reused from Maintenance.
// `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

// Object storage, for the upload steps: every object exists; removals are recorded.
const bucket = vi.hoisted(() => ({ removed: [] as string[] }))
vi.mock("@/modules/files/lib/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/files/lib/s3")>()),
  storageConfigured: () => true,
  presignUpload: async () => "http://storage.test/upload",
  statObject: async () => ({ size: 1234, mime: "application/pdf" }),
  removeObjects: async (keys: string[]) => void bucket.removed.push(...keys),
}))

const { actions, TaxInputError } = await import("@/modules/tax/actions")
const { search } = await import("@/modules/tax/search")
const { updateYearInput, addItemInput } = await import("@/modules/tax/schema")
const { actAs, loadViewer } = await import("@/core/auth")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-tax-alice-${run}`
const bob = `test-tax-bob-${run}`
const marker = `tax-${run}`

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

async function insertFile(owner: string, name: string) {
  const [row] = await as(owner, (sql) => sql<{ id: string }[]>`
    insert into files_files (name, size_bytes, mime, storage_key)
    values (${name}, 1234, 'application/pdf', ${`${owner}/${crypto.randomUUID()}`}) returning id`)
  return row!.id
}

let aliceYear = ""
let aliceItem = ""
let aliceFile = ""
let bobFile = ""

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`
      insert into auth."user" (id, name, email, email_verified)
      values (${id}, ${id}, ${`${id}@test.local`}, true)`
  }
  ;[{ id: aliceYear }] = await as(alice, (sql) => sql<{ id: string }[]>`insert into tax_years (year) values (2030) returning id`)
  ;[{ id: aliceItem }] = await as(alice, (sql) => sql<{ id: string }[]>`
    insert into tax_items (year_id, kind, title) values (${aliceYear}, 'donations', ${`Receipts ${marker}`}) returning id`)
  aliceFile = await insertFile(alice, `potvrzeni-${marker}.pdf`)
  bobFile = await insertFile(bob, `bob-${marker}.pdf`)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("tax RLS", () => {
  it("creates a year for the viewer with the defaults, one per year", async () => {
    const [row] = await as(alice, (sql) => sql`
      select owner_id, filing, employers, excluded_transactions, notes from tax_years where id = ${aliceYear}`)
    expect(row).toEqual({ owner_id: alice, filing: "undecided", employers: null, excluded_transactions: [], notes: "" })
    expect(await pgError(as(alice, (sql) => sql`insert into tax_years (year) values (2030)`))).toBe("23505")
    // Bob can have his own 2030.
    expect(await pgError(as(bob, (sql) => sql`insert into tax_years (year) values (2030)`))).toBeNull()
  })

  it("hides one user's years, papers and links from another and from anonymous sessions", async () => {
    await as(alice, (sql) => sql`insert into tax_item_files (item_id, file_id) values (${aliceItem}, ${aliceFile})`)
    const bobSees = await as(bob, (sql) => sql`
      select (select count(*)::int from tax_years where owner_id = ${alice}) as years,
             (select count(*)::int from tax_items where owner_id = ${alice}) as items,
             (select count(*)::int from tax_item_files where owner_id = ${alice}) as files`)
    expect(bobSees[0]).toEqual({ years: 0, items: 0, files: 0 })
    const anon = await as(null, (sql) => sql`
      select (select count(*)::int from tax_years) + (select count(*)::int from tax_items) + (select count(*)::int from tax_item_files) as n`)
    expect(anon[0]!.n).toBe(0)
  })

  it("refuses someone else's year, item or file, even by a guessed id", async () => {
    // Bob's paper on Alice's year: the (owner_id, year_id) key has no such row.
    expect(await pgError(as(bob, (sql) => sql`insert into tax_items (year_id, title) values (${aliceYear}, 'x')`))).toBe("23503")
    // Alice attaching Bob's file: the foreign key would pass (it bypasses RLS); the policy doesn't.
    expect(await pgError(as(alice, (sql) => sql`insert into tax_item_files (item_id, file_id) values (${aliceItem}, ${bobFile})`))).toBe("42501")
    // Bob linking his own file to Alice's paper.
    expect(await pgError(as(bob, (sql) => sql`insert into tax_item_files (item_id, file_id) values (${aliceItem}, ${bobFile})`))).toBe("23503")
    const result = await as(bob, async (sql) => ({
      years: (await sql`update tax_years set notes = 'x' where id = ${aliceYear}`).count,
      items: (await sql`delete from tax_items where id = ${aliceItem}`).count,
      files: (await sql`delete from tax_item_files where item_id = ${aliceItem}`).count,
    }))
    expect(result).toEqual({ years: 0, items: 0, files: 0 })
  })

  it("checks years, answers, kinds, statuses and lengths", async () => {
    const bad = [
      as(alice, (sql) => sql`insert into tax_years (year) values (1999)`),
      as(alice, (sql) => sql`update tax_years set employers = 'many' where id = ${aliceYear}`),
      as(alice, (sql) => sql`update tax_years set filing = 'fax' where id = ${aliceYear}`),
      as(alice, (sql) => sql`update tax_years set notes = ${"x".repeat(2001)} where id = ${aliceYear}`),
      as(alice, (sql) => sql`insert into tax_items (year_id, kind, title) values (${aliceYear}, 'Bad Kind', 'x')`),
      as(alice, (sql) => sql`insert into tax_items (year_id, title, status) values (${aliceYear}, 'x', 'lost')`),
      as(alice, (sql) => sql`insert into tax_items (year_id, title) values (${aliceYear}, '')`),
    ]
    for (const p of bad) expect(await pgError(p)).toBe("23514")
  })

  it("deleting a file unlinks it; deleting a year removes its papers and keeps the files", async () => {
    const [year] = await as(alice, (sql) => sql<{ id: string }[]>`insert into tax_years (year) values (2031) returning id`)
    const [item] = await as(alice, (sql) => sql<{ id: string }[]>`insert into tax_items (year_id, title) values (${year!.id}, 'Temp') returning id`)
    const temp = await insertFile(alice, `temp-${marker}.pdf`)
    await as(alice, (sql) => sql`insert into tax_item_files (item_id, file_id) values (${item!.id}, ${temp}), (${item!.id}, ${aliceFile})`)
    await as(alice, (sql) => sql`delete from files_files where id = ${temp}`)
    const [links] = await admin`select count(*)::int as n from tax_item_files where item_id = ${item!.id}`
    expect(links!.n).toBe(1)
    await as(alice, (sql) => sql`delete from tax_years where id = ${year!.id}`)
    const [left] = await admin`
      select (select count(*)::int from tax_items where id = ${item!.id}) as items,
             (select count(*)::int from files_files where id = ${aliceFile}) as file`
    expect(left).toEqual({ items: 0, file: 1 })
  })
})

describe("tax actions (as a signed-in viewer)", () => {
  const asAlice = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(alice))!, fn)

  it("starts a year with the usual papers, once", async () => {
    const year = await asAlice(() => actions.createYear.handler({ year: 2032 }))
    expect(year.items.map((i) => i.kind)).toEqual(["employer-income", "declaration", "pension", "life-insurance", "donations", "mortgage"])
    expect(year.items.every((i) => i.status === "missing")).toBe(true)
    expect(year.verdict.kind).toBe("incomplete")
    expect(year.deadlines.find((d) => d.id === "electronic")!.day).toBe("2033-05-02")
    expect(year.rulesNote).toContain("2026")
    const again = await asAlice(() => actions.createYear.handler({ year: 2032 }))
    expect(again.id).toBe(year.id)
    expect(again.items).toHaveLength(6)
  })

  it("answers lead to a path, the filing method to a deadline, and suggestions follow", async () => {
    let year = await asAlice(() =>
      actions.updateYear.handler({ year: 2032, employers: "one", declaration: "yes", otherIncome: "none", foreignIncome: "no", filing: "employer" }),
    )
    expect(year.verdict.kind).toBe("settlement")
    expect(year.main).toBe("settlement")
    expect(year.suggestions.map((s) => s.id)).toEqual(["settlement-request"])
    year = await asAlice(() => actions.updateYear.handler({ year: 2032, employers: "parallel", otherIncome: "over", filing: "advisor" }))
    expect(year.verdict.kind).toBe("file")
    expect(year.main).toBe("advisor")
    expect(year.suggestions.map((s) => s.id)).toEqual(["other-income", "advisor-poa", "last-return"])
    year = await asAlice(() => actions.updateYear.handler({ year: 2032, sideJob: "advances" }))
    expect(year.answers.sideJob).toBe("advances")
    // Back to one employer: the follow-up answer goes.
    year = await asAlice(() => actions.updateYear.handler({ year: 2032, employers: "one" }))
    expect(year.answers.sideJob).toBeNull()
    await expect(asAlice(() => actions.updateYear.handler({ year: 2044, filing: "paper" }))).rejects.toThrow(TaxInputError)
  })

  it("never takes a birth number into notes or titles", () => {
    expect(updateYearInput.safeParse({ year: 2032, notes: "My RČ is 905123/1234" }).success).toBe(false)
    expect(addItemInput.safeParse({ year: 2032, kind: "custom", title: "7801011218" }).success).toBe(false)
    expect(updateYearInput.safeParse({ year: 2032, notes: "Call payroll 777 123 456" }).success).toBe(true)
  })

  it("adds papers from the library (another Potvrzení per employer) or by name, and changes them", async () => {
    const second = await asAlice(() => actions.addItem.handler({ year: 2032, kind: "employer-income", title: `Potvrzení: Bistro ${marker}` }))
    expect(second).toMatchObject({ kind: "employer-income", czech: expect.stringContaining("Potvrzení") })
    await expect(asAlice(() => actions.addItem.handler({ year: 2032, kind: "donations" }))).rejects.toThrow(/already/)
    await expect(asAlice(() => actions.addItem.handler({ year: 2032, kind: "no-such-paper" }))).rejects.toThrow(/Pick a paper/)
    const custom = await asAlice(() => actions.addItem.handler({ year: 2032, kind: "custom", title: `Rent contract ${marker}` }))
    expect(custom).toMatchObject({ kind: "custom", czech: "", rule: null, status: "missing" })
    const updated = await asAlice(() => actions.updateItem.handler({ id: custom.id, status: "requested", note: "Landlord sends it in January" }))
    expect(updated).toMatchObject({ status: "requested", note: "Landlord sends it in January" })
    const year = (await asAlice(() => actions.getYear.handler({ year: 2032 })))!
    expect(year.counts).toMatchObject({ total: 8, requested: 1, missing: 7 })
    expect(year.items.at(-1)!.id).toBe(custom.id)
  })

  it("attaches the viewer's files, not Bob's, and detaching keeps the file", async () => {
    const year = (await asAlice(() => actions.getYear.handler({ year: 2032 })))!
    const paper = year.items[0]!
    const attached = await asAlice(() => actions.attachFiles.handler({ id: paper.id, fileIds: [aliceFile, aliceFile] }))
    expect(attached.files.map((f) => f.name)).toEqual([`potvrzeni-${marker}.pdf`])
    await expect(asAlice(() => actions.attachFiles.handler({ id: paper.id, fileIds: [bobFile] }))).rejects.toThrow(/no longer exists/)
    const detached = await asAlice(() => actions.detachFile.handler({ id: paper.id, fileId: aliceFile }))
    expect(detached.files).toEqual([])
    const [file] = await admin`select count(*)::int as n from files_files where id = ${aliceFile}`
    expect(file!.n).toBe(1)
  })

  it("keeps a paper to 20 files across calls, not only within one", async () => {
    const year = (await asAlice(() => actions.getYear.handler({ year: 2032 })))!
    const paper = year.items[1]!
    const many = await Promise.all(Array.from({ length: 21 }, (_, i) => insertFile(alice, `scan-${i}-${marker}.pdf`)))
    await asAlice(() => actions.attachFiles.handler({ id: paper.id, fileIds: many.slice(0, 20) }))
    // Attaching one already there again is fine; one more is not.
    await asAlice(() => actions.attachFiles.handler({ id: paper.id, fileIds: [many[0]!] }))
    await expect(asAlice(() => actions.attachFiles.handler({ id: paper.id, fileIds: [many[20]!] }))).rejects.toThrow(/up to 20 files/)
    const after = (await asAlice(() => actions.getYear.handler({ year: 2032 })))!
    expect(after.items[1]!.files).toHaveLength(20)
  })

  it("an upload to a full paper fails without leaving the file behind in Files", async () => {
    const { prepareUpload, confirmUpload } = await import("@/modules/tax/server-actions")
    const paper = (await asAlice(() => actions.getYear.handler({ year: 2032 })))!.items[1]!
    expect(paper.files).toHaveLength(20)
    const name = `one-too-many-${marker}.pdf`
    const prepared = await asAlice(() => prepareUpload({ year: 2032, name, size: 1234, type: "application/pdf" }))
    if (!prepared.ok) throw new Error(prepared.error)
    const confirmed = await asAlice(() =>
      confirmUpload({ itemId: paper.id, key: prepared.value.key, name, folderId: prepared.value.folderId }),
    )
    expect(confirmed).toMatchObject({ ok: false, error: expect.stringMatching(/up to 20 files/) })
    const [left] = await admin`select count(*)::int as n from files_files where owner_id = ${alice} and name = ${name}`
    expect(left!.n).toBe(0)
    expect(bucket.removed).toContain(prepared.value.key)
  })

  it("lists years, finds papers, never Bob's, and deletes a year", async () => {
    const years = await asAlice(() => actions.listYears.handler({}))
    expect(years.map((y) => y.year)).toEqual([2032, 2030])
    expect(years[0]!.main.id).toBe("advisor")
    const hits = await asAlice(() => search(marker, 10))
    expect(hits.map((h) => h.title)).toEqual(expect.arrayContaining([`Rent contract ${marker}`, `Receipts ${marker}`]))
    const yearHits = await asAlice(() => search("tax 2032", 10))
    expect(yearHits[0]).toMatchObject({ title: "Tax year 2032", href: "/app/tax/2032" })
    const bobView = await actAs((await loadViewer(bob))!, () => actions.getYear.handler({ year: 2032 }))
    expect(bobView).toBeNull()
    expect(await asAlice(() => actions.deleteYear.handler({ year: 2032 }))).toEqual({ deleted: 1 })
    expect(await asAlice(() => actions.getYear.handler({ year: 2032 }))).toBeNull()
  })
})

describe("as the site owner: Budget and Maintenance", () => {
  // A year far ahead: never one the owner really keeps (the restore drill runs this against a copy of production).
  const YEAR = 2091
  let owner = ""
  let createdOwner = false
  let account = ""
  let other = ""
  const madeReminders: string[] = []
  const tx: Record<string, string> = {}
  const asOwner = async <T>(fn: () => Promise<T>) => actAs((await loadViewer(owner))!, fn)

  beforeAll(async () => {
    const [row] = await admin`select app.site_owner_id() as id`
    if (row?.id) owner = row.id
    else {
      owner = `test-tax-owner-${run}`
      createdOwner = true
      await admin`
        insert into auth."user" (id, name, email, email_verified, role)
        values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
    }
    await admin`delete from tax_years where owner_id = ${owner} and year = ${YEAR}`
    ;[{ id: account }] = await admin<{ id: string }[]>`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`Main ${marker}`}, 'CZK') returning id`
    ;[{ id: other }] = await admin<{ id: string }[]>`
      insert into budget_accounts (owner_id, name, currency) values (${owner}, ${`Savings ${marker}`}, 'CZK') returning id`
    const add = async (key: string, amount: number, day: string, tags: string[], note = "", accountId = account, transferId: string | null = null) => {
      const [t] = await admin<{ id: string }[]>`
        insert into budget_transactions (owner_id, account_id, amount_minor, occurred_on, note, tags, transfer_id)
        values (${owner}, ${accountId}, ${amount}, ${day}, ${note}, ${tags}, ${transferId}) returning id`
      tx[key] = t!.id
    }
    await add("salary", 3_000_000, `${YEAR}-01-10`, ["salary"])
    await add("tips", 450_000, `${YEAR}-02-10`, ["tips"])
    await add("gift", -100_000, `${YEAR}-03-01`, ["tax-donation"], "Red Cross")
    await add("gift2", -20_000, `${YEAR}-04-01`, ["tax-donation"], "Shelter")
    await add("pension", -300_000, `${YEAR}-05-01`, ["tax-pension"], "DPS")
    const transfer = crypto.randomUUID()
    await add("out", -500_000, `${YEAR}-06-01`, [], "", account, transfer)
    await add("in", 500_000, `${YEAR}-06-01`, [], "", other, transfer)
    await add("lastYear", 999_900, `${YEAR - 1}-12-31`, ["salary"])
  })

  afterAll(async () => {
    await admin`delete from tax_years where owner_id = ${owner} and year = ${YEAR}`
    await admin`delete from budget_transactions where account_id in (${account}, ${other})`
    await admin`delete from budget_accounts where id in (${account}, ${other})`
    for (const id of madeReminders) await admin`delete from maintenance_items where id = ${id}`
    if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  })

  it("sums the year's money in from Budget, by category and tag, without transfers or other years", async () => {
    await asOwner(() => actions.createYear.handler({ year: YEAR }))
    const money = (await asOwner(() => actions.money.handler({ year: YEAR })))!
    expect(money.currency).toBe("CZK")
    expect(money.income.totalMinor).toBe(3_450_000)
    expect(money.income.byTag.map((t) => [t.key, t.minor])).toEqual([
      ["salary", 3_000_000],
      ["tips", 450_000],
    ])
    expect(money.deductions.map((g) => [g.tag, g.includedMinor, g.includedCount])).toEqual([
      ["tax-donation", 120_000, 2],
      ["tax-pension", 300_000, 1],
    ])
  })

  it("leaves a payment out of the candidate deductions and back in, without touching Budget", async () => {
    expect(await asOwner(() => actions.setExcluded.handler({ year: YEAR, transactionId: tx.gift2!, excluded: true }))).toEqual({ excludedCount: 1 })
    // Twice is still once.
    expect(await asOwner(() => actions.setExcluded.handler({ year: YEAR, transactionId: tx.gift2!, excluded: true }))).toEqual({ excludedCount: 1 })
    let money = (await asOwner(() => actions.money.handler({ year: YEAR })))!
    const donations = money.deductions.find((g) => g.tag === "tax-donation")!
    expect([donations.includedMinor, donations.candidates.find((c) => c.id === tx.gift2)!.excluded]).toEqual([100_000, true])
    await asOwner(() => actions.setExcluded.handler({ year: YEAR, transactionId: tx.gift2!, excluded: false }))
    money = (await asOwner(() => actions.money.handler({ year: YEAR })))!
    expect(money.deductions[0]!.includedMinor).toBe(120_000)
    const [t] = await admin`select tags from budget_transactions where id = ${tx.gift2!}`
    expect(t!.tags).toEqual(["tax-donation"])
  })

  it("reuses Maintenance's tax return chore as the reminder: adds it once on the computed day, moves it with the filing method", async () => {
    const before = await asOwner(() => actions.reminders.handler({ year: YEAR }))
    expect(before.available).toBe(true)
    const existing = before.linked.find((l) => l.which === "return")
    await asOwner(() => actions.updateYear.handler({ year: YEAR, filing: "electronic" }))
    if (existing) {
      // The owner already has the yearly chore: it is reused, never duplicated.
      expect((await asOwner(() => actions.addReminder.handler({ year: YEAR, which: "return" }))).id).toBe(existing.id)
      return
    }
    expect(before.missing).toMatchObject({ which: "return" })
    const made = await asOwner(() => actions.addReminder.handler({ year: YEAR, which: "return" }))
    madeReminders.push(made.id)
    // 1 May 2092 is a Thursday holiday → Friday 2 May.
    const [row] = await admin`select template, due_on::text as due, yearly_month, yearly_day, remind_days from maintenance_items where id = ${made.id}`
    expect(row).toEqual({ template: "cz-tax-return", due: `${YEAR + 1}-05-02`, yearly_month: 5, yearly_day: 1, remind_days: 30 })
    expect((await asOwner(() => actions.addReminder.handler({ year: YEAR, which: "return" }))).id).toBe(made.id)

    await asOwner(() => actions.updateYear.handler({ year: YEAR, filing: "paper" }))
    const after = await asOwner(() => actions.reminders.handler({ year: YEAR }))
    expect(after.missing).toBeNull()
    expect(after.linked.find((l) => l.id === made.id)).toMatchObject({ dueOn: `${YEAR + 1}-05-02`, expected: `${YEAR + 1}-04-01`, sameSeason: true })
    const synced = await asOwner(() => actions.syncReminder.handler({ year: YEAR, which: "return" }))
    expect(synced.dueOn).toBe(`${YEAR + 1}-04-01`)

    // The employer's settlement path asks for the other chore.
    await asOwner(() => actions.updateYear.handler({ year: YEAR, filing: "employer" }))
    const settlement = await asOwner(() => actions.reminders.handler({ year: YEAR }))
    if (!settlement.linked.some((l) => l.which === "settlement")) {
      expect(settlement.missing).toMatchObject({ which: "settlement", day: `${YEAR + 1}-02-15` })
    }
  })
})
