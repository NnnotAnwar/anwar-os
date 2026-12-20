import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { INDEXNOW_SIGNATURE_HEADERS, INDEXNOW_SYNC_PATH, indexNowApiSecret } from "@/lib/indexnow"
import { verifyRequest } from "@/lib/signed-request"
import { IndexNowQueue, queueIndexNowSync, requestIndexNowSync } from "./indexnow-queue"
import { indexNowLevel, sentPaths, type IndexNowRun, type IndexNowState } from "./indexnow-view"

const MIN = 60_000

describe("IndexNowQueue", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("turns a burst of saves into one sync, after the last one", async () => {
    const send = vi.fn(async () => {})
    const queue = new IndexNowQueue({ enabled: () => true, send, debounceMs: 2 * MIN, maxWaitMs: 10 * MIN })
    queue.queue()
    await vi.advanceTimersByTimeAsync(MIN)
    queue.queue()
    await vi.advanceTimersByTimeAsync(MIN)
    queue.queue()
    await vi.advanceTimersByTimeAsync(2 * MIN - 1)
    expect(send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(send).toHaveBeenCalledOnce()
    expect(queue.pending).toBe(false)
  })

  it("doesn't wait longer than maxWait while saves keep coming", async () => {
    const send = vi.fn(async () => {})
    const queue = new IndexNowQueue({ enabled: () => true, send, debounceMs: 2 * MIN, maxWaitMs: 10 * MIN })
    for (let i = 0; i < 12; i++) {
      queue.queue()
      await vi.advanceTimersByTimeAsync(MIN)
    }
    expect(send).toHaveBeenCalledOnce()
  })

  it("does nothing when IndexNow is off here (dev, tests, other hosts)", async () => {
    const send = vi.fn(async () => {})
    const queue = new IndexNowQueue({ enabled: () => false, send })
    queue.queue()
    expect(queue.pending).toBe(false)
    await vi.runAllTimersAsync()
    expect(send).not.toHaveBeenCalled()
  })

  it("never throws into the write that queued it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const queue = new IndexNowQueue({
      enabled: () => {
        throw new Error("env")
      },
      send: async () => {},
    })
    expect(() => queue.queue()).not.toThrow()
    const failing = new IndexNowQueue({ enabled: () => true, send: async () => Promise.reject(new Error("down")), debounceMs: 10 })
    failing.queue()
    await vi.advanceTimersByTimeAsync(10)
    expect(warn).toHaveBeenCalledWith("indexnow: the queued sync didn't run", expect.any(Error))
    warn.mockRestore()
  })

  it("is a no-op from the app's write path in tests", () => {
    expect(() => queueIndexNowSync()).not.toThrow()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe("requestIndexNowSync", () => {
  const AUTH = "b".repeat(48)

  it("calls web's own endpoint over loopback, signed", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 200 }))
    await requestIndexNowSync("content", { BETTER_AUTH_SECRET: AUTH, PORT: "3100" }, fetchImpl)
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(`http://127.0.0.1:3100${INDEXNOW_SYNC_PATH}`)
    expect(
      verifyRequest({
        secret: indexNowApiSecret(AUTH),
        method: "POST",
        path: INDEXNOW_SYNC_PATH,
        body: init.body as string,
        headers: new Headers(init.headers),
        names: INDEXNOW_SIGNATURE_HEADERS,
      }),
    ).toEqual({ ok: true })
    expect(JSON.parse(init.body as string)).toEqual({ trigger: "content" })
  })

  it("logs a refusal, and stays quiet without an auth secret", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 401 }))
    await requestIndexNowSync("content", { BETTER_AUTH_SECRET: AUTH }, fetchImpl)
    expect(warn).toHaveBeenCalledWith("indexnow: sync endpoint answered 401 nope")
    fetchImpl.mockClear()
    await requestIndexNowSync("content", {}, fetchImpl)
    expect(fetchImpl).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe("the Ops tile's reading", () => {
  const run = (over: Partial<IndexNowRun> = {}): IndexNowRun => ({
    at: "2026-12-20T14:02:00Z",
    trigger: "deploy",
    status: "ok",
    httpStatus: 202,
    statusText: "Accepted",
    urlCount: 12,
    paths: ["/", "/cv", "/tools/qr", "/tools/hash"],
    error: null,
    ...over,
  })
  const state = (latest: IndexNowRun | null): IndexNowState => ({ enabled: true, keyPath: "/k.txt", latest, lastOk: null, tracked: 30 })

  it("is OK once accepted, needs attention on a refused key or request, watch on 429 or silence", () => {
    expect(indexNowLevel(state(null))).toBe("unknown")
    expect(indexNowLevel(state(run()))).toBe("ok")
    expect(indexNowLevel(state(run({ status: "failed", httpStatus: 403 })))).toBe("bad")
    expect(indexNowLevel(state(run({ status: "failed", httpStatus: 422 })))).toBe("bad")
    expect(indexNowLevel(state(run({ status: "failed", httpStatus: 429 })))).toBe("warn")
    expect(indexNowLevel(state(run({ status: "failed", httpStatus: null })))).toBe("warn")
  })

  it("lists the first few paths sent", () => {
    expect(sentPaths(run())).toBe("/, /cv, /tools/qr and 9 more")
    expect(sentPaths(run({ urlCount: 2, paths: ["/", "/cv"] }))).toBe("/, /cv")
  })
})
