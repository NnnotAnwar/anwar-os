import { describe, expect, it } from "vitest"
import { builtinByRef, builtinRef, builtinTemplates, MAX_ITEM_CHARS, newItems, packingProgress, parseItems } from "./packing"
import { cleanTag, slugTag, TAG_SHAPE, uniqueTag } from "./tag"

describe("packing", () => {
  it("has weekend, beach and winter templates, found by their ref", () => {
    expect(builtinTemplates.map((t) => t.name)).toEqual(["Weekend", "Beach", "Winter"])
    expect(builtinByRef(builtinRef("beach"))?.items).toContain("Sunscreen")
    expect(builtinByRef("builtin:moon")).toBeNull()
    for (const t of builtinTemplates) expect(new Set(t.items.map((i) => i.toLowerCase())).size).toBe(t.items.length)
  })

  it("reads a pasted list, one item per line, bullets dropped", () => {
    expect(parseItems("- Passport\n\n • Adapter \r\n* Charger\nSocks")).toEqual(["Passport", "Adapter", "Charger", "Socks"])
    expect(parseItems("x".repeat(200))[0]).toHaveLength(MAX_ITEM_CHARS)
  })

  it("adds only what isn't on the list yet, whatever the case", () => {
    expect(newItems(["Passport", "Socks"], ["socks", "Hat", "hat", " ", "Gloves"])).toEqual(["Hat", "Gloves"])
  })

  it("counts progress", () => {
    expect(packingProgress([{ checked: true }, { checked: false }, { checked: true }])).toEqual({ packed: 2, total: 3, percent: 67 })
    expect(packingProgress([])).toEqual({ packed: 0, total: 0, percent: 0 })
  })
})

describe("the budget tag", () => {
  it("is made from the trip's name", () => {
    expect(slugTag("Lisbon & Porto 2027")).toBe("lisbon-porto-2027")
    expect(slugTag("Plzeň")).toBe("plzeň")
    expect(slugTag("!!!")).toBe("trip")
    expect(slugTag("a".repeat(50))).toHaveLength(40)
    expect(TAG_SHAPE.test(slugTag("Lisbon & Porto 2027"))).toBe(true)
  })

  it("gets a number when another trip has it", () => {
    expect(uniqueTag("lisbon", [])).toBe("lisbon")
    expect(uniqueTag("lisbon", ["Lisbon"])).toBe("lisbon-2")
    expect(uniqueTag("lisbon", ["lisbon", "lisbon-2"])).toBe("lisbon-3")
    expect(uniqueTag("a".repeat(40), ["a".repeat(40)])).toBe(`${"a".repeat(38)}-2`)
  })

  it("drops the leading #", () => {
    expect(cleanTag(" #lisbon ")).toBe("lisbon")
    expect(TAG_SHAPE.test("two words")).toBe(false)
  })
})
