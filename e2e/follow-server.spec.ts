// Autosave editors follow the server (src/lib/use-autosave.ts): Next keeps a
// page you left alive, and an item can change elsewhere meanwhile (MCP, a bot,
// another tab). Coming back by a link, or the page coming back after another
// action while it's open, shows the newer copy, and what you type next is
// saved on top of it instead of putting the old values back. Fixtures are
// inserted for the seeded owner through MIGRATION_DATABASE_URL and removed
// afterwards. Phone sizes: iPhone 17 and Samsung S24.
import { randomBytes, randomUUID } from "node:crypto"
import { expect, test, type Page } from "@playwright/test"
import { adminDb, OWNER, ownerCredentials } from "./support"

test.use({ storageState: OWNER })

const tag = randomBytes(3).toString("hex")
const admin = adminDb()
let ownerId = ""

test.beforeAll(async () => {
  const [owner] = await admin`select id from auth."user" where email = ${ownerCredentials().email}`
  ownerId = owner!.id as string
})

test.afterAll(async () => {
  const like = `%${tag}%`
  await admin`delete from goals_goals where title like ${like}`
  await admin`delete from media_items where title like ${like}`
  await admin`delete from notes_notes where title like ${like}`
  await admin`delete from cv_experience where role like ${like}`
  await admin`delete from cv_skills where name like ${like}`
  await admin.end()
})

const IPHONE = { width: 402, height: 874 }
const GALAXY = { width: 360, height: 780 }

/** The visible field holding `value` (the CV's rows have no unique labels). */
async function inputHolding(page: Page, value: string) {
  const inputs = page.locator("main input:visible")
  const find = () => inputs.evaluateAll((els, v) => els.findIndex((e) => (e as HTMLInputElement).value === v), value)
  await expect.poll(find).toBeGreaterThan(-1)
  return inputs.nth(await find())
}

test("goal: a change made elsewhere shows on return by a link and in place, and typing saves on top of it", async ({ page }) => {
  await page.setViewportSize(IPHONE)
  const id = randomUUID()
  const year = new Date().getFullYear()
  await admin`insert into goals_goals (id, owner_id, year, title, why) values (${id}, ${ownerId}, ${year}, ${`Run ${tag}`}, 'Health')`

  await page.goto(`/app/goals/${id}`)
  await expect(page.locator("#goal-title")).toHaveValue(`Run ${tag}`)

  // Changed elsewhere while the page is open; back to it by a link, the kept-alive editor shows the newer copy.
  await admin`update goals_goals set title = ${`Run far ${tag}`} where id = ${id}`
  await page.getByRole("link", { name: "Goals", exact: true }).click()
  await expect(page).toHaveURL(/\/app\/goals$/)
  await page.getByRole("link", { name: `Run far ${tag}` }).click()
  await expect(page.locator("#goal-title")).toHaveValue(`Run far ${tag}`)

  // In place: another action brings the page back; the form takes the newer copy without a remount.
  await admin`update goals_goals set why = 'Health (from the bot)' where id = ${id}`
  await page.getByRole("button", { name: "Mark achieved" }).click()
  const why = page.getByLabel("Why it matters")
  await expect(why).toHaveValue("Health (from the bot)")

  await why.fill("Health (from the bot) and fun")
  await expect
    .poll(async () => (await admin`select title, why from goals_goals where id = ${id}`)[0])
    .toEqual({ title: `Run far ${tag}`, why: "Health (from the bot) and fun" })
})

test("media: an edit from elsewhere reaches the open editor, and the next save keeps it", async ({ page }) => {
  await page.setViewportSize(GALAXY)
  const id = randomUUID()
  await admin`
    insert into media_items (id, owner_id, kind, status, title, creator, notes)
    values (${id}, ${ownerId}, 'book', 'in_progress', ${`Dune ${tag}`}, 'Frank Herbert', 'Great start')`

  await page.goto(`/app/media/${id}`)
  await expect(page.getByLabel("Author")).toHaveValue("Frank Herbert")

  await admin`update media_items set notes = 'Great start. Slow middle (bot)', current_page = 120 where id = ${id}`
  // The /now switch is its own action: the page comes back with the newer copy.
  await page.getByText("Show on /now").click()
  await expect(page.getByLabel("Notes")).toHaveValue("Great start. Slow middle (bot)")
  await expect(page.getByLabel("Current page")).toHaveValue("120")

  const author = page.getByLabel("Author")
  await author.fill("Frank Herbert Jr")
  await expect
    .poll(async () => (await admin`select creator, notes, current_page from media_items where id = ${id}`)[0])
    .toEqual({ creator: "Frank Herbert Jr", notes: "Great start. Slow middle (bot)", current_page: 120 })
})

test("note: the block editor loads a newer copy while nothing is unsaved, and typing goes on from there", async ({ page }) => {
  await page.setViewportSize(IPHONE)
  const id = randomUUID()
  await admin`insert into notes_notes (id, owner_id, title, body) values (${id}, ${ownerId}, ${`Shopping ${tag}`}, ${"First line.\n\nSecond line."})`

  await page.goto(`/app/notes/${id}`)
  const body = page.locator("#note-body")
  await expect(body).toContainText("Second line.")
  await admin`update notes_notes set body = ${"First line.\n\nSecond line, from the bot.\n\n- [ ] Milk"} where id = ${id}`
  await page.getByRole("link", { name: "Notes", exact: true }).click()
  await expect(page).toHaveURL(/\/app\/notes$/)
  await page.getByRole("link", { name: new RegExp(`Shopping ${tag}`) }).first().click()
  await expect(body).toContainText("Second line, from the bot.")

  // In place: pinning brings the page back; the title changed elsewhere comes in.
  await admin`update notes_notes set title = ${`Shopping list ${tag}`} where id = ${id}`
  await page.getByRole("button", { name: "Pin note" }).click()
  await expect(page.locator("#note-title")).toHaveValue(`Shopping list ${tag}`)

  await body.getByText("Milk").click()
  await page.keyboard.press("ControlOrMeta+ArrowRight")
  await page.keyboard.type(" and eggs")
  await expect
    .poll(async () => (await admin`select title, body from notes_notes where id = ${id}`)[0])
    .toEqual({ title: `Shopping list ${tag}`, body: "First line.\n\nSecond line, from the bot.\n\n- [ ] Milk and eggs" })
})

test("CV: an entry changed elsewhere follows when the page comes back, and typing saves on top of it", async ({ page }) => {
  await page.setViewportSize(GALAXY)
  const id = randomUUID()
  await admin`insert into cv_experience (id, owner_id, role, organization) values (${id}, ${ownerId}, ${`Developer ${tag}`}, 'Acme')`
  await admin`insert into cv_skills (owner_id, name, category) values (${ownerId}, ${`TypeScript ${tag}`}, 'Development')`

  await page.goto("/app/cv")
  const role = await inputHolding(page, `Developer ${tag}`)
  await admin`update cv_experience set organization = 'Acme s.r.o. (MCP)' where id = ${id}`

  // A save in another card brings the page back: the entry takes the newer copy.
  const skill = await inputHolding(page, `TypeScript ${tag}`)
  await skill.fill(`TypeScript ${tag}!`)
  await inputHolding(page, "Acme s.r.o. (MCP)")

  await role.fill(`Developer ${tag} II`)
  await expect
    .poll(async () => (await admin`select role, organization from cv_experience where id = ${id}`)[0])
    .toEqual({ role: `Developer ${tag} II`, organization: "Acme s.r.o. (MCP)" })
})
