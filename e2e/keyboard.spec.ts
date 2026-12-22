// Keyboard use across the app shell: the skip link, focus coming back when a
// sheet closes, arrow keys in segmented controls, and the list's star rating.
// A done, unrated book is inserted for the seeded owner and removed after.
import { randomBytes } from "node:crypto"
import { expect, test, type Page } from "@playwright/test"
import { adminDb, OWNER, ownerCredentials } from "./support"

test.use({ storageState: OWNER })

const word = `kbd${randomBytes(3).toString("hex")}`
const admin = adminDb()

test.beforeAll(async () => {
  const [owner] = await admin`select id from auth."user" where email = ${ownerCredentials().email}`
  await admin`
    insert into media_items (owner_id, kind, status, title, finished_on)
    values (${owner!.id as string}, 'book', 'done', ${`Book ${word}`}, current_date)`
})

test.afterAll(async () => {
  await admin`delete from media_items where title like ${`%${word}%`}`
  await admin`delete from inbox_items where text like ${`%${word}%`}`
  await admin.end()
})

async function open(page: Page, path: string) {
  await page.goto(path)
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible()
  // The shell's keys and the pages' controls listen once hydrated.
  await page.waitForLoadState("networkidle")
}

test("the first Tab reaches a skip link that jumps past the sidebar", async ({ page }) => {
  await open(page, "/app/tasks")
  await page.keyboard.press("Tab")
  const skip = page.getByRole("link", { name: "Skip to content" })
  await expect(skip).toBeFocused()
  await expect(skip).toBeInViewport()
  await page.keyboard.press("Enter")
  await expect(page).toHaveURL(/#main$/)
  // The next Tab lands in the page, not in the sidebar's links.
  await page.keyboard.press("Tab")
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("main")))).toBe(true)
})

test("closing the capture sheet puts the focus back where it was", async ({ page }) => {
  await open(page, "/app/tasks")
  const quickAdd = page.getByLabel("New task")
  await quickAdd.focus()
  await page.keyboard.press("Escape") // leaves the field (the quick add blurs itself)
  const tab = page.getByRole("link", { name: /^Upcoming/ })
  await tab.focus()

  await page.keyboard.press("c")
  const sheet = page.getByRole("dialog", { name: "Capture" })
  await expect(sheet).toBeVisible()
  await expect(sheet.getByLabel("What’s on your mind?")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(sheet).toBeHidden()
  await expect(tab).toBeFocused()

  // Saving closes it too.
  await page.keyboard.press("c")
  await expect(sheet).toBeVisible()
  await page.keyboard.type(`Thought ${word}`)
  await page.keyboard.press("Enter")
  await expect(page.getByText("Captured to inbox")).toBeVisible()
  await expect(sheet).toBeHidden()
  await expect(tab).toBeFocused()
})

test("arrow keys move the choice in a segmented control and keep the focus there", async ({ page }) => {
  await open(page, "/app/media/new")
  const kind = page.getByRole("radiogroup").first()
  const book = kind.getByRole("radio", { name: "Book" })
  await book.focus()
  await page.keyboard.press("ArrowRight")
  const film = kind.getByRole("radio", { name: "Film" })
  await expect(film).toHaveAttribute("aria-checked", "true")
  // Picking a kind focuses the lookup field for a tap; arrowing on stays in the group.
  await expect(film).toBeFocused()
  await page.keyboard.press("End")
  await expect(kind.getByRole("radio", { name: "Series" })).toHaveAttribute("aria-checked", "true")
  await page.keyboard.press("ArrowRight")
  await expect(book).toHaveAttribute("aria-checked", "true")
  await expect(book).toBeFocused()
})

test("rating from the list by keyboard moves the focus on to the title", async ({ page }) => {
  await open(page, "/app/media?view=done")
  const stars = page.getByRole("group", { name: `Rate Book ${word}` })
  await stars.getByRole("button", { name: "4 of 5" }).focus()
  await page.keyboard.press("Enter")
  await expect(stars).toBeHidden()
  await expect(page.getByRole("link", { name: `Book ${word}` })).toBeFocused()
  await expect(page.getByRole("img", { name: "Rated 4 of 5" }).first()).toBeVisible()
})
