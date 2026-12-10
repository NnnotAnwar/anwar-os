import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
const resolved: { address: string; family: number }[] = []
vi.mock("node:dns", () => ({
  lookup: (_host: string, _opts: unknown, cb: (err: Error | null, addresses: { address: string; family: number }[]) => void) => cb(null, resolved),
}))

const { fetchFeed, publicLookup, SubscriptionError } = await import("./feed-fetch")

describe("the feed fetcher's DNS lookup", () => {
  beforeEach(() => {
    resolved.length = 0
  })

  it("hands the socket public addresses only", async () => {
    resolved.push({ address: "10.0.0.5", family: 4 }, { address: "104.18.32.7", family: 4 })
    const one = await new Promise<[unknown, unknown, unknown]>((resolve) => publicLookup("feed.example.com", {}, (e, a, f) => resolve([e, a, f])))
    expect(one).toEqual([null, "104.18.32.7", 4])
    const all = await new Promise<[unknown, unknown]>((resolve) => publicLookup("feed.example.com", { all: true }, (e, a) => resolve([e, a])))
    expect(all).toEqual([null, [{ address: "104.18.32.7", family: 4 }]])
  })

  it("refuses a name that only resolves inside (localhost, the Docker network, cloud metadata)", async () => {
    resolved.push({ address: "127.0.0.1", family: 4 }, { address: "169.254.169.254", family: 4 })
    const err = await new Promise<NodeJS.ErrnoException | null>((resolve) => publicLookup("evil.example.com", {}, (e) => resolve(e)))
    expect(err?.code).toBe("EPRIVATE")
  })

  it("turns that into a message for the owner, without connecting anywhere", async () => {
    resolved.push({ address: "192.168.1.10", family: 4 })
    await expect(fetchFeed("https://router.example.com/cal.ics", null)).rejects.toThrow(SubscriptionError)
    await expect(fetchFeed("https://router.example.com/cal.ics", null)).rejects.toThrow(/private network/)
  })
})
