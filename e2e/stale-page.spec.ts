// A page loaded before a deploy: the new server doesn't know its server
// actions. The app says it was updated and offers Reload (an installed app has
// no reload button of its own) instead of blaming the connection. The new
// server's answer is faked, as Next sends it. Phone sizes: iPhone 17 and
// Samsung S24.
import { expect, test } from "@playwright/test"
import { OWNER } from "./support"

// No service worker: once it runs the page, requests can go past page.route.
test.use({ storageState: OWNER, serviceWorkers: "block" })

for (const [name, viewport] of Object.entries({ "iPhone 17": { width: 402, height: 874 }, "Samsung S24": { width: 360, height: 780 } })) {
  test(`saving from a page older than the server offers Reload (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto("/app/prices")
    await page.route("**/app/prices*", (route) =>
      route.request().headers()["next-action"]
        ? route.fulfill({ status: 404, headers: { "x-nextjs-action-not-found": "1", "content-type": "text/plain" }, body: "Server action not found." })
        : route.fallback(),
    )
    const link = page.getByLabel("Product link")
    await link.fill("https://shop.example/thing")
    await page.getByRole("button", { name: "Watch", exact: true }).click()
    await expect(page.locator("#watch-error")).toHaveText("anwar.os was just updated. Reload the page and try again.")

    const banner = page.locator("[data-stale-banner]")
    await expect(banner).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const reload = banner.getByRole("button", { name: "Reload" })
    expect((await reload.boundingBox())!.height).toBeGreaterThanOrEqual(44)

    await page.unrouteAll()
    await reload.click()
    await expect(banner).toHaveCount(0)
    await expect(link).toHaveValue("")
  })
}
