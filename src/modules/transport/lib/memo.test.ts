import { describe, expect, it, vi } from "vitest"
import { memo } from "./memo"

function clock(start = 0) {
  let t = start
  return { now: () => t, advance: (ms: number) => void (t += ms) }
}

describe("memo", () => {
  it("serves a fresh value without loading again", async () => {
    const c = clock()
    const cache = memo<number>({ freshMs: 25_000, staleMs: 60_000, now: c.now })
    const load = vi.fn(async () => 1)
    expect(await cache.get("k", load)).toBe(1)
    c.advance(24_000)
    expect(await cache.get("k", load)).toBe(1)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("loads again once the value is no longer fresh", async () => {
    const c = clock()
    const cache = memo<number>({ freshMs: 25_000, staleMs: 60_000, now: c.now })
    await cache.get("k", async () => 1)
    c.advance(25_000)
    expect(await cache.get("k", async () => 2)).toBe(2)
  })

  it("shares one load between concurrent callers", async () => {
    const cache = memo<number>({ freshMs: 1000, staleMs: 1000 })
    let resolve!: (n: number) => void
    const load = vi.fn(() => new Promise<number>((r) => (resolve = r)))
    const a = cache.get("k", load)
    const b = cache.get("k", load)
    resolve(7)
    expect(await Promise.all([a, b])).toEqual([7, 7])
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("keeps serving the last good value when a load fails, until it's too old", async () => {
    const c = clock()
    const cache = memo<number>({ freshMs: 25_000, staleMs: 60_000, now: c.now })
    await cache.get("k", async () => 1)
    c.advance(30_000)
    const fail = async () => {
      throw new Error("down")
    }
    expect(await cache.get("k", fail)).toBe(1)
    c.advance(40_000)
    await expect(cache.get("k", fail)).rejects.toThrow("down")
  })

  it("doesn't cache failures", async () => {
    const cache = memo<number>({ freshMs: 25_000, staleMs: 60_000 })
    await expect(
      cache.get("k", async () => {
        throw new Error("down")
      }),
    ).rejects.toThrow()
    expect(await cache.get("k", async () => 3)).toBe(3)
  })

  it("drops the oldest entries beyond the cap", async () => {
    const cache = memo<string>({ freshMs: 60_000, staleMs: 60_000, maxEntries: 2 })
    await cache.get("a", async () => "a")
    await cache.get("b", async () => "b")
    await cache.get("c", async () => "c")
    const load = vi.fn(async () => "a2")
    expect(await cache.get("a", load)).toBe("a2")
    expect(load).toHaveBeenCalledTimes(1)
  })
})
