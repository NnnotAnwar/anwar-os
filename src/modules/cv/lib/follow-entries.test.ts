import { describe, expect, it } from "vitest"
import { followEntries } from "./follow-entries"

type Item = { key: string; id: string | null; initial: { role: string }; updatedAt: string | null }
const at = (minute: number) => `2026-12-22T08:${String(minute).padStart(2, "0")}:00.000Z`
const values = (e: { role: string }) => ({ role: e.role })

describe("followEntries", () => {
  const items: Item[] = [
    { key: "a", id: "a", initial: { role: "Developer" }, updatedAt: at(0) },
    { key: "draft-1", id: null, initial: { role: "" }, updatedAt: null },
  ]

  it("hands a row the server's newer copy (changed over MCP, say)", () => {
    const next = followEntries(items, [{ id: "a", role: "Lead developer", updatedAt: at(5) }], values)
    expect(next[0]).toEqual({ key: "a", id: "a", initial: { role: "Lead developer" }, updatedAt: at(5) })
    expect(next[1]).toBe(items[1])
  })

  it("keeps the same list when nothing is newer, so the rows don't re-render for nothing", () => {
    expect(followEntries(items, [{ id: "a", role: "Developer", updatedAt: at(0) }], values)).toBe(items)
    expect(followEntries(items, [{ id: "a", role: "Old", updatedAt: at(0) }], values)).toBe(items)
  })

  it("gives a row created here its server copy once the server has it", () => {
    const created = [{ ...items[1]!, id: "b" }]
    const next = followEntries(created, [{ id: "b", role: "Founder", updatedAt: at(3) }], values)
    expect(next[0]).toMatchObject({ id: "b", initial: { role: "Founder" }, updatedAt: at(3) })
  })

  it("leaves drafts and rows the copy doesn't have alone", () => {
    expect(followEntries(items, [], values)).toBe(items)
  })
})
