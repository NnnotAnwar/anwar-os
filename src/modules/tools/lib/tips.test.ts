import { describe, expect, it } from "vitest"
import { formatAdjust, parseCrew, parseCuts, splitTips, tipsSummary, type TipsSplit } from "./tips"

const ok = (result: ReturnType<typeof splitTips>) => {
  if (typeof result === "string") throw new Error(`expected a split, got ${result}`)
  return result as TipsSplit
}
const amounts = (split: TipsSplit) => split.shares.map((s) => s.amount)

describe("splitTips", () => {
  it("splits by hours, adding up to the total", () => {
    const split = ok(splitTips(1000, [{ name: "Anwar", hours: 8 }, { name: "Eva", hours: 4 }, { name: "Petr", hours: 4 }]))
    expect(split.mode).toBe("hours")
    expect(amounts(split)).toEqual([500, 250, 250])
    expect(split.perHour).toBe(62.5)
    expect(split.shares[0]!.perHour).toBe(62.5)
  })

  it("splits equally when nobody has hours", () => {
    const split = ok(splitTips(1000, [{ name: "A", hours: null }, { name: "B", hours: null }, { name: "C", hours: null }]))
    expect(split.mode).toBe("equal")
    // 333.33 each: the extra crown goes to the first.
    expect(amounts(split)).toEqual([334, 333, 333])
    expect(split.leftover).toBe(0)
    expect(split.perHour).toBeNull()
  })

  it("rounds to 10 CZK and reports what can't be split", () => {
    const split = ok(splitTips(1005, [{ name: "A", hours: 5 }, { name: "B", hours: 3 }, { name: "C", hours: 2 }], 10))
    expect(amounts(split)).toEqual([500, 300, 200])
    expect(split.leftover).toBe(5)
    expect(amounts(split).every((a) => a % 10 === 0)).toBe(true)
  })

  it("gives the remainder by the largest fractions", () => {
    // 100 over 7.5 / 2.5 / 1 hours: 68.18, 22.73, 9.09 → 68, 23, 9.
    const split = ok(splitTips(100, [{ name: "A", hours: 7.5 }, { name: "B", hours: 2.5 }, { name: "C", hours: 1 }]))
    expect(amounts(split)).toEqual([68, 23, 9])
    expect(amounts(split).reduce((a, b) => a + b, 0)).toBe(100)
  })

  it("ignores empty rows and says what's missing", () => {
    expect(splitTips(0, [{ name: "A", hours: 1 }])).toBe("no-total")
    expect(splitTips(500, [{ name: " ", hours: null }])).toBe("no-people")
    expect(splitTips(500, [{ name: "A", hours: 4 }, { name: "B", hours: null }])).toBe("missing-hours")
    expect(amounts(ok(splitTips(500, [{ name: "A", hours: 4 }, { name: "", hours: null }])))).toEqual([500])
  })

  it("keeps fractional totals' leftover exact", () => {
    const split = ok(splitTips(100.5, [{ name: "A", hours: null }, { name: "B", hours: null }]))
    expect(amounts(split)).toEqual([50, 50])
    expect(split.leftover).toBe(0.5)
  })
})

describe("parseCrew", () => {
  it("reads saved names and ignores junk", () => {
    expect(parseCrew(null)).toEqual([])
    expect(parseCrew("not json")).toEqual([])
    expect(parseCrew('{"a":1}')).toEqual([])
    expect(parseCrew('[" Anwar ", "", 3, "Eva"]')).toEqual(["Anwar", "Eva"])
  })
})

describe("tipsSummary", () => {
  const date = new Date(2026, 11, 14, 22, 0)

  it("lists amounts with hours", () => {
    const split = ok(splitTips(2400, [{ name: "Anwar", hours: 7.5 }, { name: "Eva", hours: 3.75 }, { name: "", hours: 3.75 }]))
    expect(tipsSummary(2400, split, date)).toBe(
      "Tips 14 Dec · 2 400 Kč\nAnwar 1 200 (7.5 h)\nEva 600 (3.75 h)\nPerson 3 600 (3.75 h)",
    )
  })

  it("leaves hours out of an equal split and notes the leftover", () => {
    const split = ok(splitTips(1005, [{ name: "A", hours: null }, { name: "B", hours: null }], 10))
    expect(tipsSummary(1005, split, date)).toBe("Tips 14 Dec · 1 005 Kč\nA 500\nB 500\n5 Kč left over")
  })
})

const N = "\u202f"
const kitchenAndPizza = [{ label: "Kitchen", percent: 10 }, { label: "Pizza", percent: 10 }]
const floor3 = (petr = 0) => [
  { name: "Anwar", hours: null },
  { name: "Eva", hours: null },
  { name: "Petr", hours: null, adjust: petr },
]
const sumAll = (split: TipsSplit) =>
  split.cuts.reduce((a, c) => a + c.amount, 0) + split.shares.reduce((a, s) => a + s.amount, 0) + split.leftover

describe("splitTips set-asides", () => {
  it("takes percentages off the top, the rest goes to the people", () => {
    const split = ok(splitTips(6000, floor3(), 1, kitchenAndPizza))
    expect(split.cuts.map((c) => c.amount)).toEqual([600, 600])
    expect(split.pool).toBe(4800)
    expect(amounts(split)).toEqual([1600, 1600, 1600])
    expect(split.each).toBe(1600)
  })

  it("rounds set-asides to the nearest step and keeps the total exact", () => {
    // 10 % of 1 055 is 105.5 → 110; the people get 940 and 5 is left over.
    const split = ok(splitTips(1055, [{ name: "A", hours: 6 }, { name: "B", hours: 4 }], 10, [{ label: "Kitchen", percent: 10 }]))
    expect(split.cuts[0]!.amount).toBe(110)
    expect(amounts(split)).toEqual([560, 380])
    expect(split.leftover).toBe(5)
    expect(sumAll(split)).toBe(1055)
  })

  it("checks the percentages", () => {
    expect(splitTips(1000, floor3(), 1, [{ label: "K", percent: 60 }, { label: "P", percent: 50 }])).toBe("cuts-over-100")
    expect(splitTips(1000, floor3(), 1, [{ label: "K", percent: -5 }])).toBe("bad-cuts")
    expect(splitTips(1000, floor3(), 1, [{ label: "K", percent: Number.NaN }])).toBe("bad-cuts")
    // Exactly 100 % leaves nothing for the floor, which is allowed.
    expect(amounts(ok(splitTips(1000, floor3(), 1, [{ label: "K", percent: 33.33 }, { label: "P", percent: 66.67 }])))).toEqual([0, 0, 0])
  })

  it("never sets aside more than the total", () => {
    const split = ok(splitTips(15, [{ name: "A", hours: null }], 10, [{ label: "K", percent: 50 }, { label: "P", percent: 50 }]))
    expect(split.cuts.map((c) => c.amount)).toEqual([10, 0])
    expect(sumAll(split)).toBe(15)
  })
})

describe("splitTips adjustments", () => {
  it("gives the third exactly 500 less than the other two", () => {
    // Pool 4 000: the two get (4 000 + 500) / 3 = 1 500, the third 1 000.
    const split = ok(splitTips(5000, floor3(-500), 1, kitchenAndPizza))
    expect(amounts(split)).toEqual([1500, 1500, 1000])
    expect(split.shares[2]!.adjust).toBe(-500)
    expect(split.each).toBe(1500)
    expect(split.pool).toBe(4000)
  })

  it("rounds the shared part and keeps the sum exact", () => {
    const split = ok(splitTips(6000, floor3(-500), 1, kitchenAndPizza))
    expect(amounts(split)).toEqual([1767, 1767, 1266])
    expect(sumAll(split)).toBe(6000)
  })

  it("works with hours and with a plus", () => {
    const split = ok(splitTips(1100, [{ name: "A", hours: 5 }, { name: "B", hours: 5, adjust: 100 }]))
    expect(amounts(split)).toEqual([500, 600])
    expect(split.perHour).toBe(100)
    expect(split.shares[1]!.perHour).toBe(120)
  })

  it("refuses an adjustment that would take someone below zero", () => {
    expect(splitTips(1000, [{ name: "A", hours: null, adjust: 1200 }, { name: "B", hours: null }])).toBe("adjust-too-big")
    expect(splitTips(1000, [{ name: "A", hours: 1, adjust: -200 }, { name: "B", hours: 9 }])).toBe("adjust-too-big")
  })

  it("keeps set-asides + people + leftover equal to the total", () => {
    for (const total of [1, 99, 1005, 2399.5, 6000, 12345]) {
      for (const step of [1, 10]) {
        for (const adjust of [0, -5, 7, -100]) {
          const result = splitTips(
            total,
            [{ name: "A", hours: 7.5 }, { name: "B", hours: 3.25 }, { name: "C", hours: 1, adjust }],
            step,
            [{ label: "K", percent: 12.5 }, { label: "P", percent: 7 }],
          )
          if (typeof result === "string") continue
          expect(Math.round(sumAll(result) * 100) / 100).toBe(total)
          expect(result.shares.every((s) => s.amount >= 0)).toBe(true)
        }
      }
    }
  })
})

describe("parseCuts", () => {
  it("tells nothing saved from an empty list", () => {
    expect(parseCuts(null)).toBeNull()
    expect(parseCuts("nope")).toBeNull()
    expect(parseCuts("[]")).toEqual([])
    expect(parseCuts('[{"label":" Kitchen ","percent":"10"},{"label":1},"x"]')).toEqual([{ label: "Kitchen", percent: "10" }])
  })
})

describe("tipsSummary with set-asides and adjustments", () => {
  it("lists the set-asides, then the people with their adjustment", () => {
    const split = ok(splitTips(6000, floor3(-500), 1, kitchenAndPizza))
    expect(tipsSummary(6000, split, new Date(2026, 11, 14))).toBe(
      `Tips 14 Dec · 6${N}000 Kč\nKitchen 10 % 600\nPizza 10 % 600\nAnwar 1${N}767\nEva 1${N}767\nPetr 1${N}266 (−500)`,
    )
    expect(formatAdjust(200)).toBe("+200")
  })
})
