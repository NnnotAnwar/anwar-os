import { describe, expect, it } from "vitest"
import { weeklyBars } from "./bars"

const days = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ day: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), views: i + 1 }))

describe("weeklyBars", () => {
  it("sums runs of seven ending on the last day, a shorter run first", () => {
    const bars = weeklyBars(days(16))
    expect(bars.map((b) => b.views)).toEqual([1 + 2, [3, 4, 5, 6, 7, 8, 9].reduce((a, b) => a + b), [10, 11, 12, 13, 14, 15, 16].reduce((a, b) => a + b)])
    expect(bars.at(-1)!.label).toBe("10 Jan – 16 Jan")
    expect(bars[0]!.key).toBe("2026-01-01")
  })

  it("keeps every view", () => {
    const daily = days(90)
    const bars = weeklyBars(daily)
    expect(bars).toHaveLength(13)
    expect(bars.reduce((s, b) => s + b.views, 0)).toBe(daily.reduce((s, d) => s + d.views, 0))
  })

  it("with average, shows each run's average day, so a short first run isn't a dip", () => {
    const bars = weeklyBars(days(16), true)
    expect(bars.map((b) => b.views)).toEqual([2 /* 1.5 */, 6, 13])
    expect(bars.map((b) => b.per)).toEqual(["/day", "/day", "/day"])
    expect(weeklyBars(days(8), true)[0]).toMatchObject({ views: 1, label: "1 Jan" })
    expect(weeklyBars(days(8), true)[0]!.per).toBeUndefined()
  })

  it("is empty for no days", () => {
    expect(weeklyBars([])).toEqual([])
  })
})
