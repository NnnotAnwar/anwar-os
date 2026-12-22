// public/sw.js, run in a sandbox with an in-memory Cache API and a fake
// network: what it saves, what it serves offline, what it never touches, and
// the update path (a new version deletes the old version's caches).
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { forgetCachedPages } from "./client"
import { openOutbox } from "./outbox"

const ORIGIN = "https://anwar.example"
const source = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8")

const keyOf = (input: string | { url: string }) => new URL(typeof input === "string" ? input : input.url, ORIGIN).href

class FakeCache {
  entries = new Map<string, Response>()
  async match(input: string | { url: string }) {
    return this.entries.get(keyOf(input))?.clone()
  }
  async put(input: string | { url: string }, response: Response) {
    this.entries.set(keyOf(input), response)
  }
  async delete(input: string | { url: string }) {
    return this.entries.delete(keyOf(input))
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url))
  }
  async addAll(urls: string[]) {
    for (const url of urls) this.entries.set(keyOf(url), new Response(`precached ${url}`))
  }
}

class FakeCacheStorage {
  stores = new Map<string, FakeCache>()
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new FakeCache())
    return this.stores.get(name)!
  }
  async keys() {
    return [...this.stores.keys()]
  }
  async delete(name: string) {
    return this.stores.delete(name)
  }
  async match(input: string | { url: string }) {
    for (const cache of this.stores.values()) {
      const hit = await cache.match(input)
      if (hit) return hit
    }
    return undefined
  }
}

/** A Response with the fields a browser sets and Node's doesn't (type, redirected, url). */
function served(body: string | null, init: ResponseInit & { type?: string; redirected?: boolean; url?: string } = {}) {
  const response = new Response(body, init)
  Object.defineProperty(response, "type", { value: init.type ?? "basic" })
  Object.defineProperty(response, "redirected", { value: init.redirected ?? false })
  if (init.url) Object.defineProperty(response, "url", { value: init.url })
  return response
}

const html = (text: string) =>
  served(`<!doctype html><title>${text}</title>`, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "script-src 'nonce-abc'" },
  })

type Listener = (event: unknown) => void

function loadWorker(cacheStorage = new FakeCacheStorage(), indexedDB = new IDBFactory()) {
  const listeners = new Map<string, Listener>()
  let network: (request: { url: string }, init?: RequestInit) => Promise<Response> = async () => {
    throw new TypeError("Failed to fetch")
  }
  const self = {
    location: new URL(ORIGIN),
    registration: { navigationPreload: { enable: async () => {} } },
    clients: { claim: async () => {}, matchAll: async () => [] },
    skipWaiting: async () => {},
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
  }
  runInNewContext(source, {
    self,
    caches: cacheStorage,
    indexedDB,
    fetch: (request: string | { url: string }, init?: RequestInit) =>
      network(typeof request === "string" ? { url: keyOf(request) } : request, init),
    URL,
    Request,
    Response,
    Headers,
    Promise,
    Date,
    Map,
    console,
    setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
    clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
  })

  async function lifecycle(type: "install" | "activate") {
    const waits: Promise<unknown>[] = []
    listeners.get(type)!({ waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
  }

  function fetchEvent(url: string, { mode = "navigate", headers = {}, clientId = "client-1" }: { mode?: string; headers?: Record<string, string>; clientId?: string } = {}) {
    let response: Promise<Response> | undefined
    const waits: Promise<unknown>[] = []
    listeners.get("fetch")!({
      request: { url: new URL(url, ORIGIN).href, method: "GET", mode, headers: new Headers(headers) },
      preloadResponse: Promise.resolve(undefined),
      resultingClientId: clientId,
      respondWith: (p: Promise<Response>) => {
        response = p
      },
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    })
    return {
      response,
      /** Background work (saving a copy) finished. */
      settled: async () => {
        await response?.catch(() => undefined)
        for (let i = 0; i < waits.length; i++) await waits[i]
      },
    }
  }

  async function message(data: Record<string, unknown>, sourceId = "client-1") {
    let reply: unknown
    const waits: Promise<unknown>[] = []
    listeners.get("message")!({
      data,
      source: { id: sourceId },
      ports: [{ postMessage: (m: unknown) => (reply = m) }],
      waitUntil: (p: Promise<unknown>) => waits.push(p),
    })
    await Promise.all(waits)
    return reply
  }

  /** A Background Sync event: replays the outbox. */
  async function sync() {
    const waits: Promise<unknown>[] = []
    listeners.get("sync")!({ tag: "anwar-os-outbox", waitUntil: (p: Promise<unknown>) => waits.push(p) })
    await Promise.all(waits)
  }

  /** The page's side: what navigator.serviceWorker.controller.postMessage delivers. */
  const controller = {
    postMessage(data: unknown, transfer: MessagePort[] = []) {
      listeners.get("message")!({ data, source: { id: "client-1" }, ports: transfer, waitUntil: () => {} })
    },
  }

  return {
    caches: cacheStorage,
    indexedDB,
    controller,
    sync,
    setNetwork: (fn: typeof network) => {
      network = fn
    },
    lifecycle,
    fetchEvent,
    message,
    pages: async () => [...((await cacheStorage.open("anwar-os-pages-v1")).entries.keys())].map((u) => new URL(u).pathname),
  }
}

describe("service worker", () => {
  beforeEach(() => {
    vi.useRealTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("updates cleanly: a new version deletes the old version's caches and keeps others", async () => {
    const storage = new FakeCacheStorage()
    for (const name of ["anwar-os-shell-v2", "anwar-os-static", "anwar-os-pages-v0", "someone-elses-cache"]) await storage.open(name)
    const sw = loadWorker(storage)
    await sw.lifecycle("install")
    await sw.lifecycle("activate")
    expect((await storage.keys()).sort()).toEqual(["anwar-os-shell-v3", "someone-elses-cache"])
    expect(await (await storage.open("anwar-os-shell-v3")).match("/offline.html")).toBeTruthy()
  })

  it("saves a visited app page and serves it, CSP and all, when the network is gone", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Inbox live"))
    const online = sw.fetchEvent("/app/inbox")
    expect(await (await online.response!).text()).toContain("Inbox live")
    await online.settled()
    expect(await sw.pages()).toEqual(["/app/inbox"])

    sw.setNetwork(async () => {
      throw new TypeError("Failed to fetch")
    })
    const offline = sw.fetchEvent("/app/inbox", { clientId: "client-2" })
    const response = await offline.response!
    expect(await response.text()).toContain("Inbox live")
    expect(response.headers.get("content-security-policy")).toBe("script-src 'nonce-abc'")
    const savedAt = response.headers.get("x-anwar-saved-at")
    expect(Date.parse(savedAt!)).not.toBeNaN()

    expect(await sw.message({ type: "page-info", path: "/app/inbox" }, "client-2")).toEqual({ fromCache: true, savedAt })
    // A page loaded live isn't reported as a saved copy (after the key's short grace period).
    expect(await sw.message({ type: "page-info", path: "/app/tasks" }, "client-9")).toEqual({ fromCache: false, savedAt: null })
  })

  it("saves only plain addresses, but serves the saved page for any query", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Tasks with a sheet open"))
    const withQuery = sw.fetchEvent("/app/tasks?task=123")
    await withQuery.settled()
    expect(await sw.pages()).toEqual([])

    sw.setNetwork(async () => html("Tasks"))
    await sw.fetchEvent("/app/tasks/").settled()
    expect(await sw.pages()).toEqual(["/app/tasks"])

    sw.setNetwork(async () => {
      throw new TypeError("offline")
    })
    expect(await (await sw.fetchEvent("/app/tasks?view=upcoming").response!).text()).toContain("Tasks")
  })

  it("never saves other pages, errors or non-HTML; offline they get the offline page", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Settings"))
    await sw.fetchEvent("/app/settings").settled()
    sw.setNetwork(async () => served("oops", { status: 500, headers: { "content-type": "text/html" } }))
    await sw.fetchEvent("/app/notes").settled()
    sw.setNetwork(async () => served("{}", { status: 200, headers: { "content-type": "application/json" } }))
    await sw.fetchEvent("/app/budget").settled()
    expect(await sw.pages()).toEqual([])

    sw.setNetwork(async () => {
      throw new TypeError("offline")
    })
    expect(await (await sw.fetchEvent("/app/settings").response!).text()).toBe("precached /offline.html")
  })

  it("drops every saved page when one redirects (signed out)", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Today"))
    await sw.fetchEvent("/app").settled()
    expect(await sw.pages()).toEqual(["/app"])

    sw.setNetwork(async () => served(null, { type: "opaqueredirect" }))
    await sw.fetchEvent("/app/notes").settled()
    expect(await sw.caches.keys()).not.toContain("anwar-os-pages-v1")
  })

  it("shows the saved copy when the network hangs (iOS: connected, no internet)", async () => {
    vi.useFakeTimers()
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Budget"))
    await sw.fetchEvent("/app/budget").settled()

    sw.setNetwork(() => new Promise(() => {}))
    const event = sw.fetchEvent("/app/budget")
    await vi.advanceTimersByTimeAsync(6000)
    expect(await (await event.response!).text()).toContain("Budget")
  })

  it("forgets saved pages when the app asks (sign-out)", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    sw.setNetwork(async () => html("Notes"))
    await sw.fetchEvent("/app/notes").settled()
    expect(await sw.message({ type: "forget-pages" })).toEqual({ ok: true })
    expect(await sw.caches.keys()).not.toContain("anwar-os-pages-v1")
  })

  it("never saves a page whose fetch was under way when the app signed out", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const fetched: string[] = []
    sw.setNetwork(async (request) => {
      fetched.push(new URL(request.url).pathname)
      await gate
      return html(request.url)
    })
    const warming = sw.message({ type: "warm-pages" })
    const opening = sw.fetchEvent("/app/notes")
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(await sw.message({ type: "forget-pages" })).toEqual({ ok: true })
    release()
    await warming
    await opening.settled()
    expect(await sw.pages()).toEqual([])
    // …and warming stopped there: the rest would load without a session.
    expect(fetched.sort()).toEqual(["/app", "/app/notes"])
  })

  it("never saves a page under way when the app's sign-out clears the saved pages", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    sw.setNetwork(async (request) => {
      await gate
      return html(request.url)
    })
    const warming = sw.message({ type: "warm-pages" })
    await new Promise((resolve) => setTimeout(resolve, 0))
    // What sign-out (clearOfflineData) and the sign-in page do: clear from the page.
    vi.stubGlobal("navigator", { serviceWorker: { controller: sw.controller } })
    vi.stubGlobal("caches", sw.caches)
    try {
      await forgetCachedPages()
    } finally {
      vi.unstubAllGlobals()
    }
    release()
    await warming
    expect(await sw.pages()).toEqual([])
  })

  it("saves the offline pages not opened yet, once each", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    const fetched: string[] = []
    sw.setNetwork(async (request) => {
      fetched.push(new URL(request.url).pathname)
      return html(request.url)
    })
    await sw.fetchEvent("/app").settled()
    fetched.length = 0
    await sw.message({ type: "warm-pages" })
    expect(fetched).toEqual(["/app/inbox", "/app/tasks", "/app/notes", "/app/notes/new", "/app/budget", "/app/capture"])
    fetched.length = 0
    await sw.message({ type: "warm-pages" })
    expect(fetched).toEqual([])
  })

  it("saves the styles and scripts of the pages it warms, once each", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    const assets: string[] = []
    sw.setNetwork(async (request) => {
      const path = new URL(request.url).pathname
      if (path.startsWith("/_next/static/")) {
        assets.push(path)
        return served("asset", { status: 200, headers: { "cache-control": "public, max-age=31536000, immutable" } })
      }
      return served(
        `<!doctype html><link rel="stylesheet" href="/_next/static/chunks/app.css"/><link rel="preload" href="/_next/static/media/inter-s.p.abc.woff2" as="font"/>` +
          `<script src="/_next/static/chunks/shared.js" async=""></script><script src="/_next/static/chunks/${path.slice(1).replaceAll("/", "-") || "today"}.js"></script>` +
          `<script>self.__next_f.push([1,"0:[\\"/_next/static/chunks/lazy.js\\"]"])</script>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
      )
    })
    await sw.message({ type: "warm-pages" })
    const cached = [...(await sw.caches.open("anwar-os-static-v1")).entries.keys()].map((u) => new URL(u).pathname)
    expect(cached).toEqual(expect.arrayContaining(["/_next/static/chunks/app.css", "/_next/static/media/inter-s.p.abc.woff2", "/_next/static/chunks/shared.js", "/_next/static/chunks/lazy.js", "/_next/static/chunks/app-budget.js"]))
    // Shared assets are fetched once, not once per page.
    expect(assets.filter((a) => a === "/_next/static/chunks/shared.js")).toHaveLength(1)

    // Offline, a warmed page's assets come from the cache.
    sw.setNetwork(async () => {
      throw new TypeError("offline")
    })
    expect(await (await sw.fetchEvent("/_next/static/chunks/app.css", { mode: "no-cors" }).response!).text()).toBe("asset")
  })

  it("leaves the API, RSC requests and other origins to the browser", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    expect(sw.fetchEvent("/api/sync/inbox", { mode: "cors" }).response).toBeUndefined()
    expect(sw.fetchEvent("/api/auth/get-session", { mode: "cors" }).response).toBeUndefined()
    expect(sw.fetchEvent("/app/inbox", { mode: "cors", headers: { RSC: "1" } }).response).toBeUndefined()
    expect(sw.fetchEvent("/app/inbox?_rsc=abc", { mode: "cors" }).response).toBeUndefined()
    expect(sw.fetchEvent("https://cdn.fontshare.com/font.woff2", { mode: "cors" }).response).toBeUndefined()
  })

  it("serves build assets cache-first", async () => {
    const sw = loadWorker()
    await sw.lifecycle("install")
    let hits = 0
    sw.setNetwork(async () => {
      hits++
      return served("chunk", { status: 200, headers: { "cache-control": "public, max-age=31536000, immutable" } })
    })
    await (await sw.fetchEvent("/_next/static/chunks/app.js", { mode: "no-cors" }).response!).text()
    expect(await (await sw.fetchEvent("/_next/static/chunks/app.js", { mode: "no-cors" }).response!).text()).toBe("chunk")
    expect(hits).toBe(1)
  })

  it("background sync marks a refused item failed without undoing what was typed into it meanwhile", async () => {
    const sw = loadWorker()
    const box = await openOutbox(sw.indexedDB)
    const id = "00000000-0000-4000-8000-000000000001"
    await box.add({ id, kind: "note", userId: "u1", payload: { title: "Draft" } })
    sw.setNetwork(async () => {
      // The note is typed into while the server is answering.
      await box.amend(id, { title: "Draft, longer" })
      return served(JSON.stringify({ message: "Too long" }), { status: 422, headers: { "content-type": "application/json" } })
    })
    await sw.sync()
    expect(await box.get(id)).toMatchObject({ status: "failed", error: "Too long", attempts: 1, payload: { title: "Draft, longer" } })
    box.close()
  })

  it("background sync never brings back an item discarded while it was refused", async () => {
    const sw = loadWorker()
    const box = await openOutbox(sw.indexedDB)
    const id = "00000000-0000-4000-8000-000000000002"
    await box.add({ id, kind: "inbox", userId: "u1", payload: { text: "Oops" } })
    sw.setNetwork(async () => {
      await box.remove(id)
      return served(JSON.stringify({ message: "No" }), { status: 422, headers: { "content-type": "application/json" } })
    })
    await sw.sync()
    expect(await box.get(id)).toBeUndefined()
    box.close()
  })

  it("background sync sends each item as it is now, and skips one discarded since the run started", async () => {
    const sw = loadWorker()
    const box = await openOutbox(sw.indexedDB)
    const first = "00000000-0000-4000-8000-000000000003"
    const second = "00000000-0000-4000-8000-000000000004"
    const third = "00000000-0000-4000-8000-000000000005"
    await box.add({ id: first, kind: "inbox", userId: "u1", payload: { text: "One" } })
    await box.add({ id: second, kind: "inbox", userId: "u1", payload: { text: "Two" } })
    await box.add({ id: third, kind: "note", userId: "u1", payload: { title: "Three" } })
    const sent: unknown[] = []
    sw.setNetwork(async (_request, init) => {
      const body = JSON.parse(String(init!.body)) as { id: string; payload: unknown }
      sent.push(body.payload)
      if (body.id === first) {
        // While the first is on its way: the second is discarded, the third typed into.
        await box.remove(second)
        await box.amend(third, { title: "Three, edited" })
      }
      return served(JSON.stringify({ ok: true, value: null }), { status: 200, headers: { "content-type": "application/json" } })
    })
    await sw.sync()
    expect(sent).toEqual([{ text: "One" }, { title: "Three, edited" }])
    expect(await box.list()).toEqual([])
    box.close()
  })
})
