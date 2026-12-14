import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PUBLIC_TOOLS, TOOLS, visibleTools } from "./catalog"

const app = join(process.cwd(), "src/app")

describe("the tools catalog", () => {
  it("keeps private tools off the public site", () => {
    expect(PUBLIC_TOOLS.map((t) => t.slug)).not.toContain("tips")
    expect(visibleTools(false)).toBe(PUBLIC_TOOLS)
    expect(visibleTools(true).map((t) => t.slug)).toContain("tips")
  })

  it("has a page for every tool in the app, and a public one only for public tools", () => {
    for (const tool of TOOLS) {
      expect(existsSync(join(app, "(private)/app/tools", tool.slug, "page.tsx")), tool.slug).toBe(true)
      expect(existsSync(join(app, "(public)/tools", tool.slug, "page.tsx")), tool.slug).toBe(!("private" in tool && tool.private))
    }
  })
})
