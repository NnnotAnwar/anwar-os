// Search ignores accents and case (migration 0108, app.search_fold): the owner
// writes Czech, often without diacritics, so "najemni" has to find "Nájemní
// smlouva" in every module search, the ⌘K one included. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actAs, loadViewer } = await import("@/core/auth")
const { runSearch } = await import("@/core/search")
const { actions: files } = await import("@/modules/files/actions")
const { actions: notes } = await import("@/modules/notes/actions")
const { actions: people } = await import("@/modules/people/actions")
type Viewer = NonNullable<Awaited<ReturnType<typeof loadViewer>>>

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
// A word no real row contains, so a hit with it is one of these fixtures.
const marker = `zq${run}`
let owner = ""
let createdOwner = false
let viewer: Viewer
let fileId = ""
let scanId = ""

function as<T>(user: string, fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${user}, true)`
    return fn(sql)
  }) as Promise<T>
}

beforeAll(async () => {
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-accents-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  viewer = (await loadViewer(owner))!

  const t = (text: string) => `${text} ${marker}`
  await as(owner, async (sql) => {
    await sql`insert into notes_notes (title, body) values (${t("Nájemní smlouva")}, 'Byt na Žižkově'), ('Groceries', ${t("Koupit mléko a účtenka")})`
    await sql`insert into tasks_tasks (title) values (${t("Prodloužit řidičský průkaz")})`
    await sql`insert into inbox_items (text) values (${t("Zavolat na úřad")})`
    await sql`insert into links_links (url, title) values (${`https://${marker}.example/najem`}, ${t("Nájemní smlouva vzor")})`
    await sql`insert into ideas_ideas (title, tags) values (${t("Výlet do Šumavy")}, ${["cestování"]})`
    await sql`insert into people_people (name, tags) values (${t("Jiří Novák")}, ${["přátelé"]})`
    await sql`insert into media_items (kind, title, creator) values ('book', ${t("Saturnin")}, 'Zdeněk Jirotka')`
    await sql`insert into calendar_events (title, start_at, end_at) values (${t("Schůzka s pronajímatelem")}, now() + interval '1 day', now() + interval '1 day 1 hour')`
    await sql`insert into documents_documents (owner_id, name, expires_on) values (${owner}, ${t("Řidičský průkaz")}, current_date + 400)`
    await sql`insert into goals_goals (title, year) values (${t("Naučit se česky")}, 2026)`
    await sql`insert into habits_habits (name, weekdays) values (${t("Čtení")}, 127)`
    await sql`insert into journal_entries (day, text) values ('2026-11-20', ${t("Procházka po Petříně")})`
    await sql`insert into loans_loans (direction, what, name, remind_on) values ('lent', ${t("Vrtačka")}, 'Tomáš', current_date + 14)`
    await sql`insert into maintenance_items (title, schedule, due_on) values (${t("Výměna filtru")}, 'once', '2030-01-01')`
    await sql`insert into parcels_parcels (tracking_number, carrier, label) values (${`${marker.toUpperCase()}A1`}, 'ppl', ${t("Boty z Zásilkovny")})`
    await sql`insert into prices_watches (url, title) values (${`https://www.alza.cz/${marker}`}, ${t("Sluchátka")})`
    await sql`insert into projects_projects (title, slug) values (${t("Řešení")}, ${`reseni-${marker}`})`
    await sql`insert into trips_trips (name, starts_on, ends_on, budget_tag) values (${t("Výlet Brno")}, '2030-05-01', '2030-05-05', ${`brno-${run}`})`
    await sql`insert into warranties_items (name, purchased_on, ends_on) values (${t("Lednička")}, '2025-01-01', '2027-01-01')`
    const [account] = await sql`insert into budget_accounts (name) values (${`Hotovost ${run}`}) returning id`
    await sql`
      insert into budget_transactions (account_id, amount_minor, occurred_on, note, tags)
      values (${account!.id}, -34900, current_date, ${t("Účtenka Albert")}, ${["potraviny"]})`
    const [file] = await sql`
      insert into files_files (name, size_bytes, mime, storage_key, tags)
      values (${t("Nájemní smlouva") + ".pdf"}, 1234, 'application/pdf', ${`${owner}/${crypto.randomUUID()}`}, ${["bydlení"]})
      returning id`
    fileId = file!.id
    const [scan] = await sql`
      insert into files_files (name, size_bytes, mime, storage_key)
      values (${`IMG_${marker}.jpg`}, 2345, 'image/jpeg', ${`${owner}/${crypto.randomUUID()}`})
      returning id`
    scanId = scan!.id
    await sql`insert into files_text (file_id, status, method, content) values (${scanId}, 'indexed', 'ocr', 'Účtenka Billa, celkem 249 Kč')`
    await sql`insert into files_documents (title, body) values (${t("Poznámky")}, ${`${"Úvod. ".repeat(80)}Kauce za byt je v nájemní smlouvě.`})`
  })
  await admin`insert into feedback_items (owner_id, kind, message) values (${owner}, 'suggestion', ${t("Přidejte vyhledávání bez háčků")})`
})

afterAll(async () => {
  const like = `%${marker}%`
  for (const [table, column] of [
    ["notes_notes", "title"],
    ["notes_notes", "body"],
    ["tasks_tasks", "title"],
    ["inbox_items", "text"],
    ["links_links", "url"],
    ["ideas_ideas", "title"],
    ["people_people", "name"],
    ["media_items", "title"],
    ["calendar_events", "title"],
    ["documents_documents", "name"],
    ["goals_goals", "title"],
    ["habits_habits", "name"],
    ["journal_entries", "text"],
    ["loans_loans", "what"],
    ["maintenance_items", "title"],
    ["parcels_parcels", "label"],
    ["prices_watches", "url"],
    ["projects_projects", "slug"],
    ["trips_trips", "name"],
    ["warranties_items", "name"],
    ["files_files", "name"],
    ["files_documents", "title"],
    ["feedback_items", "message"],
  ] as const) {
    await admin`delete from ${admin(table)} where ${admin(column)} like ${like}`
  }
  await admin`delete from budget_transactions where account_id in (select id from budget_accounts where name = ${`Hotovost ${run}`})`
  await admin`delete from budget_accounts where name = ${`Hotovost ${run}`}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

const search = (q: string, module?: string) => actAs(viewer, () => runSearch(viewer, q, { module }))
const found = async (q: string, module: string) => JSON.stringify((await search(q, module)).groups.flatMap((g) => g.hits)).includes(marker)

describe("app.search_fold", () => {
  it("drops accents and case", async () => {
    const [row] = await as(owner, (sql) => sql`select app.search_fold('Nájemní smlouva, Řidičský PRŮKAZ, Účtenka, Ёлка') as folded`)
    expect(row!.folded).toBe("najemni smlouva, ridicsky prukaz, uctenka, елка")
  })

  it("lets the planner use the folded trigram index", async () => {
    const plan = await admin.begin(async (sql) => {
      await sql`set local enable_seqscan = off`
      return sql`explain select id from files_files where app.search_fold(name) like app.search_fold(${"%najemni%"})`
    })
    expect(plan.map((r) => r["QUERY PLAN"]).join("\n")).toContain("files_files_name_fold_idx")
  })
})

describe("⌘K search without diacritics", () => {
  const cases: [module: string, query: string][] = [
    ["notes", "najemni smlouva"],
    ["notes", "uctenka"],
    ["tasks", "ridicsky prukaz"],
    ["inbox", "zavolat na urad"],
    ["links", "NAJEMNI"],
    ["ideas", "sumavy"],
    ["ideas", "cestovani"],
    ["people", "jiri novak"],
    ["people", "pratele"],
    ["media", "zdenek jirotka"],
    ["calendar", "schuzka"],
    ["documents", "ridicsky prukaz"],
    ["goals", "cesky"],
    ["habits", "cteni"],
    ["journal", "petrine"],
    ["loans", "vrtacka"],
    ["maintenance", "vymena"],
    ["parcels", "zasilkovny"],
    ["prices", "sluchatka"],
    ["projects", "reseni"],
    ["trips", "vylet brno"],
    ["warranties", "lednicka"],
    ["budget", "uctenka albert"],
    ["files", "najemni smlouva"],
    ["files", "bydleni"],
    ["files", "uctenka billa"],
    ["feedback", "hacku"],
  ]

  it.each(cases)("%s finds its row for “%s”", async (module, query) => {
    expect(await found(query, module)).toBe(true)
  })

  it("still finds the accented spelling, and the folded one in any case", async () => {
    expect(await found("Nájemní", "notes")).toBe(true)
    expect(await found("NÁJEMNÍ SMLOUVA", "notes")).toBe(true)
    expect(await found("nájemni", "files")).toBe(true)
  })

  it("ranks an accent-free exact start like an accented one", async () => {
    const { groups } = await search(`najemni smlouva ${marker}`, "notes")
    expect(groups[0]!.hits[0]!.title).toBe(`Nájemní smlouva ${marker}`)
  })
})

describe("module searches without diacritics", () => {
  it("Files finds names, tags and OCR text", async () => {
    const ids = async (query: string) => (await actAs(viewer, () => files.search.handler({ query, limit: 30 }))).map((r) => r.id)
    expect(await ids("najemni")).toContain(fileId)
    expect(await ids("Najemni Smlouva")).toContain(fileId)
    expect(await ids("bydleni")).toContain(fileId)
    expect(await ids("uctenka")).toContain(scanId)
  })

  it("Files centres a document's snippet on an accent-free match", async () => {
    const results = await actAs(viewer, () => files.search.handler({ query: "najemni smlouve", limit: 30 }))
    const doc = results.find((r) => r.kind === "document" && r.name === `Poznámky ${marker}`)
    expect(doc?.kind === "document" && doc.excerpt).toContain("nájemní smlouvě")
  })

  it("Notes and People list filters", async () => {
    const list = await actAs(viewer, () => notes.list.handler({ query: "uctenka", limit: 20 }))
    expect(list.map((n) => n.title)).toContain("Groceries")
    const everyone = await actAs(viewer, () => people.list.handler({ query: "novak", limit: 50 }))
    expect(JSON.stringify(everyone)).toContain(`Jiří Novák ${marker}`)
  })
})
