// The motion pieces that carry meaning: a refused field shakes once per try
// (and not at all with reduced motion), and a rolling figure is in the page
// once, as text, for screen readers. One inbox item is added and removed.
import { devices, expect, test, type Page } from "@playwright/test"
import { adminDb, expectNoHorizontalScroll, OWNER, ownerCredentials } from "./support"

test.use({ storageState: OWNER })

type Counted = Window & { shakes?: number }

async function countShakes(page: Page) {
  await page.addInitScript(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (frames, options) {
      if (typeof options === "object" && options.id === "field-shake") (window as Counted).shakes = ((window as Counted).shakes ?? 0) + 1
      return animate.call(this, frames, options)
    }
  })
  return () => page.evaluate(() => (window as Counted).shakes ?? 0)
}

test("a refused field shakes once per try", async ({ page }) => {
  const shakes = await countShakes(page)
  await page.goto("/app/loans/new")
  await page.waitForLoadState("networkidle")
  const save = page.getByRole("main").getByRole("button", { name: "Save" })
  await save.click()
  await expect(page.locator("[aria-invalid=true]").first()).toBeVisible()
  await expect.poll(shakes).toBeGreaterThan(0)
  const once = await shakes()
  // The first shake is over; sent again unchanged, the form says no again.
  await page.waitForTimeout(400)
  expect(await shakes()).toBe(once)
  await save.click()
  await expect.poll(shakes).toBe(once * 2)
})

test("nothing shakes with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const shakes = await countShakes(page)
  await page.goto("/app/loans/new")
  await page.waitForLoadState("networkidle")
  await page.getByRole("main").getByRole("button", { name: "Save" }).click()
  await expect(page.locator("[aria-invalid=true]").first()).toBeVisible()
  await page.waitForTimeout(300)
  expect(await shakes()).toBe(0)
})

test("a rolling figure is read as its value, once", async ({ page }) => {
  await page.goto("/app/analytics")
  const figure = page.getByRole("main").locator(".text-metric").first()
  await expect(figure).toHaveText(/^[\d,]+$/)
  const drawn = await figure.locator(".roll-digit").evaluateAll((cells) => cells.map((c) => (c as HTMLElement).style.getPropertyValue("--d")).join(""))
  expect(drawn).toBe((await figure.textContent())!.replaceAll(",", ""))
})

test("an arriving inbox card never widens the page on a phone", async ({ browser }) => {
  const admin = adminDb()
  const [item] = await admin`insert into inbox_items (owner_id, text)
    select id, 'Motion spec item' from auth."user" where email = ${ownerCredentials().email} returning id`
  const context = await browser.newContext({ ...devices["Galaxy S24"], viewport: { width: 360, height: 780 }, storageState: OWNER })
  const page = await context.newPage()
  await page.addInitScript(() => {
    const seen = window as Window & { wide?: string[] }
    seen.wide = []
    const look = () => {
      const width = Math.max(window.innerWidth, document.documentElement.scrollWidth)
      // Before the page is there, the width is the browser's own default.
      if (document.querySelector("main") && width > 360) {
        // Says what did it: what reaches past the edge, and what is moving.
        const past = [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > 360.01)
        const moving = document.getAnimations().map((a) => a.effect as KeyframeEffect)
        const name = (el: Element | null) => `${el?.tagName}.${el?.getAttribute("class")?.slice(0, 80)} to ${el?.getBoundingClientRect().right}`
        seen.wide!.push(`${width}px wide; past the edge: ${past.map(name).join(", ")}; moving: ${moving.map((e) => `${name(e.target)}${e.pseudoElement ?? ""}`).join(", ")}`)
      }
      requestAnimationFrame(look)
    }
    look()
  })
  await page.goto("/app/inbox")
  await expect(page.getByRole("region", { name: "Process the next item" })).toBeVisible()
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => (window as Window & { wide?: string[] }).wide)).toEqual([])
  // With room to spare: the capture box once kept its default 20 characters'
  // width, which fits or not depending on the system's fonts.
  await page.setViewportSize({ width: 320, height: 780 })
  await expectNoHorizontalScroll(page)
  await context.close()
  await admin`delete from inbox_items where id = ${item!.id}`
  await admin.end()
})
