import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import {
  INDEXNOW_ENDPOINT,
  INDEXNOW_KEY,
  INDEXNOW_KEY_PATH,
  INDEXNOW_MAX_URLS,
  INDEXNOW_SIGNATURE_HEADERS,
  INDEXNOW_SYNC_PATH,
  describeIndexNowStatus,
  indexNowApiSecret,
  indexNowBody,
  indexNowEnabled,
  planIndexNow,
  submitIndexNow,
  toIndexNowEntries,
  toPaths,
} from "./indexnow"
import { verifyRequest } from "./signed-request"

const root = join(__dirname, "..", "..")
const ORIGIN = "https://anwar-os.com"
const at = (iso: string) => new Date(iso)

describe("the IndexNow key", () => {
  it("is 32 hex characters (the protocol allows 8–128 of a-z, A-Z, 0-9 and -)", () => {
    expect(INDEXNOW_KEY).toMatch(/^[0-9a-f]{32}$/)
    expect(INDEXNOW_KEY_PATH).toBe(`/${INDEXNOW_KEY}.txt`)
  })

  it("is served from public/<key>.txt with the key as its only content", () => {
    expect(readFileSync(join(root, "public", `${INDEXNOW_KEY}.txt`), "utf8").trim()).toBe(INDEXNOW_KEY)
  })

  it("skips the proxy (no CSP or redirects on a plain text file)", () => {
    const proxy = readFileSync(join(root, "src", "proxy.ts"), "utf8")
    expect(proxy).toContain(`${INDEXNOW_KEY}\\\\.txt|`)
  })
})

describe("indexNowEnabled", () => {
  const prod = { NODE_ENV: "production", BETTER_AUTH_URL: "https://anwar-os.com" }
  it("is on only for a production build serving https://anwar-os.com", () => {
    expect(indexNowEnabled(prod)).toBe(true)
    expect(indexNowEnabled({ ...prod, BETTER_AUTH_URL: "https://anwar-os.com/ " })).toBe(true)
  })
  it("is off in dev, tests, CI and e2e, on other hosts, and with INDEXNOW=off", () => {
    expect(indexNowEnabled({ ...prod, NODE_ENV: "development" })).toBe(false)
    expect(indexNowEnabled({ ...prod, NODE_ENV: "test" })).toBe(false)
    expect(indexNowEnabled({ ...prod, BETTER_AUTH_URL: "http://localhost:3000" })).toBe(false)
    expect(indexNowEnabled({ ...prod, BETTER_AUTH_URL: "http://anwar-os.com" })).toBe(false)
    expect(indexNowEnabled({ ...prod, BETTER_AUTH_URL: "https://staging.anwar-os.com" })).toBe(false)
    expect(indexNowEnabled({ ...prod, BETTER_AUTH_URL: undefined })).toBe(false)
    expect(indexNowEnabled({ ...prod, INDEXNOW: "off" })).toBe(false)
    expect(indexNowEnabled({ ...prod, INDEXNOW: "OFF " })).toBe(false)
  })
})

describe("planIndexNow", () => {
  const record = [
    { url: `${ORIGIN}/`, lastmod: at("2026-12-01T10:00:00Z") },
    { url: `${ORIGIN}/writing/old`, lastmod: at("2026-11-01T10:00:00Z") },
    { url: `${ORIGIN}/writing/gone`, lastmod: at("2026-11-02T10:00:00Z") },
    { url: `${ORIGIN}/tools/qr`, lastmod: null },
    { url: `${ORIGIN}/contact`, lastmod: null },
  ]

  it("sends everything the first time", () => {
    const current = [
      { url: `${ORIGIN}/`, lastmod: at("2026-12-01T10:00:00Z") },
      { url: `${ORIGIN}/tools/qr`, lastmod: null },
    ]
    expect(planIndexNow(current, [])).toEqual({ urls: [`${ORIGIN}/`, `${ORIGIN}/tools/qr`], upsert: current, remove: [] })
  })

  it("then only new, changed and removed URLs; code-only pages once, when new", () => {
    const current = [
      { url: `${ORIGIN}/`, lastmod: at("2026-12-01T10:00:00Z") }, // unchanged
      { url: `${ORIGIN}/writing/old`, lastmod: at("2026-12-20T09:00:00Z") }, // edited
      { url: `${ORIGIN}/writing/new`, lastmod: at("2026-12-20T09:30:00Z") }, // published
      { url: `${ORIGIN}/tools/qr`, lastmod: null }, // code-only, known
      { url: `${ORIGIN}/tools/new-tool`, lastmod: null }, // code-only, new
      { url: `${ORIGIN}/contact`, lastmod: null },
    ]
    const plan = planIndexNow(current, record)
    expect(plan.urls).toEqual([`${ORIGIN}/writing/old`, `${ORIGIN}/writing/new`, `${ORIGIN}/tools/new-tool`, `${ORIGIN}/writing/gone`])
    expect(plan.upsert.map((e) => e.url)).toEqual([`${ORIGIN}/writing/old`, `${ORIGIN}/writing/new`, `${ORIGIN}/tools/new-tool`])
    expect(plan.remove).toEqual([`${ORIGIN}/writing/gone`])
  })

  it("is empty when nothing moved, and ignores duplicate sitemap entries", () => {
    const current = record.filter((r) => !r.url.endsWith("/gone"))
    expect(planIndexNow([...current, current[0]!], current).urls).toEqual([])
  })

  it("sends a page that gained a lastmod of its own (the first published idea dates /ideas)", () => {
    const plan = planIndexNow([{ url: `${ORIGIN}/contact`, lastmod: at("2026-12-20T00:00:00Z") }], [{ url: `${ORIGIN}/contact`, lastmod: null }])
    expect(plan.urls).toEqual([`${ORIGIN}/contact`])
  })
})

describe("toIndexNowEntries", () => {
  it("reads Dates and ISO strings, and treats a missing or bad lastmod as none", () => {
    expect(
      toIndexNowEntries([
        { url: "a", lastModified: at("2026-12-01T00:00:00Z") },
        { url: "b", lastModified: "2026-12-02T00:00:00.000Z" },
        { url: "c" },
        { url: "d", lastModified: "nope" },
      ]),
    ).toEqual([
      { url: "a", lastmod: at("2026-12-01T00:00:00Z") },
      { url: "b", lastmod: at("2026-12-02T00:00:00Z") },
      { url: "c", lastmod: null },
      { url: "d", lastmod: null },
    ])
  })
})

describe("the request", () => {
  it("names the host, the key and the root key file", () => {
    expect(indexNowBody(ORIGIN, [`${ORIGIN}/cv`])).toEqual({
      host: "anwar-os.com",
      key: INDEXNOW_KEY,
      keyLocation: `https://anwar-os.com/${INDEXNOW_KEY}.txt`,
      urlList: [`${ORIGIN}/cv`],
    })
  })

  it("posts JSON to api.indexnow.org", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200 }))
    expect(await submitIndexNow(ORIGIN, [`${ORIGIN}/cv`], fetchImpl)).toEqual({ ok: true, status: 200, batches: 1 })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe(INDEXNOW_ENDPOINT)
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ "Content-Type": "application/json; charset=utf-8" })
    expect(JSON.parse(init.body as string)).toMatchObject({ host: "anwar-os.com", urlList: [`${ORIGIN}/cv`] })
  })

  it("splits more than 10,000 URLs into batches, and reports a pending key check (202)", async () => {
    const urls = Array.from({ length: INDEXNOW_MAX_URLS + 5 }, (_, i) => `${ORIGIN}/writing/${i}`)
    const statuses = [202, 200]
    const fetchImpl = vi.fn(async () => new Response("", { status: statuses.shift() }))
    expect(await submitIndexNow(ORIGIN, urls, fetchImpl)).toEqual({ ok: true, status: 202, batches: 2 })
    const sizes = fetchImpl.mock.calls.map((c) => JSON.parse((c as unknown as [string, RequestInit])[1].body as string).urlList.length)
    expect(sizes).toEqual([INDEXNOW_MAX_URLS, 5])
  })

  it.each([
    [400, "Bad request"],
    [403, "key not valid"],
    [422, "not on this host"],
    [429, "Too many requests"],
    [500, "HTTP 500"],
  ])("treats %i as not delivered", async (status, words) => {
    const fetchImpl = vi.fn(async () => new Response("details", { status }))
    const result = await submitIndexNow(ORIGIN, [`${ORIGIN}/cv`], fetchImpl)
    expect(result).toMatchObject({ ok: false, status })
    expect(!result.ok && result.error).toContain(words)
    expect(!result.ok && result.error).toContain("(details)")
  })

  it("stops at the first refused batch", async () => {
    const urls = Array.from({ length: INDEXNOW_MAX_URLS + 1 }, (_, i) => `${ORIGIN}/${i}`)
    const fetchImpl = vi.fn(async () => new Response("", { status: 429 }))
    expect(await submitIndexNow(ORIGIN, urls, fetchImpl)).toMatchObject({ ok: false, status: 429 })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it("reports a network error or a timeout without throwing", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("fetch failed", { cause: new Error("ECONNREFUSED") })
    })
    expect(await submitIndexNow(ORIGIN, [`${ORIGIN}/cv`], down)).toEqual({ ok: false, status: null, error: "Network error: fetch failed: ECONNREFUSED" })
    const slow = vi.fn(async () => {
      throw new DOMException("The operation was aborted due to timeout", "TimeoutError")
    })
    expect(await submitIndexNow(ORIGIN, [`${ORIGIN}/cv`], slow, 15_000)).toEqual({ ok: false, status: null, error: "No answer within 15 s" })
  })

  it("describes every documented answer", () => {
    expect(describeIndexNowStatus(200)).toMatch(/^OK/)
    expect(describeIndexNowStatus(202)).toMatch(/^Accepted/)
    expect(toPaths([`${ORIGIN}/tools/qr`, `${ORIGIN}/`, "not a url"])).toEqual(["/tools/qr", "/", "not a url"])
  })
})

describe("the sync endpoint's signature", () => {
  const AUTH = "a".repeat(48)

  it("is derived from BETTER_AUTH_SECRET, and missing when that is missing or short", () => {
    expect(indexNowApiSecret(AUTH)).toMatch(/^[0-9a-f]{64}$/)
    expect(indexNowApiSecret(AUTH)).not.toBe(indexNowApiSecret(`${AUTH}b`))
    expect(indexNowApiSecret(undefined)).toBeUndefined()
    expect(indexNowApiSecret("short")).toBeUndefined()
  })

  it("is what infra/deploy.sh's script signs with (run here with a fake fetch)", async () => {
    const deploy = readFileSync(join(root, "infra", "deploy.sh"), "utf8")
    const js = deploy.match(/<<'JS' \|\| true\n([\s\S]*?)\nJS\n/)?.[1]
    expect(js).toBeTruthy()

    let sent: { url: string; init: RequestInit } | undefined
    const fetchImpl = async (url: string, init: RequestInit) => {
      sent = { url, init }
      return new Response('{"status":"skipped","reason":"disabled"}', { status: 200 })
    }
    const exited = new Promise<number>((resolve) => {
      const fakeProcess = { env: { BETTER_AUTH_SECRET: AUTH, PORT: "3000" }, exit: resolve }
      const log = vi.fn()
      new Function("require", "process", "fetch", "console", js!)(createRequire(import.meta.url), fakeProcess, fetchImpl, { log })
    })
    expect(await exited).toBe(0)

    expect(sent!.url).toBe(`http://127.0.0.1:3000${INDEXNOW_SYNC_PATH}`)
    const headers = new Headers(sent!.init.headers)
    const verdict = verifyRequest({
      secret: indexNowApiSecret(AUTH),
      method: "POST",
      path: INDEXNOW_SYNC_PATH,
      body: sent!.init.body as string,
      headers,
      names: INDEXNOW_SIGNATURE_HEADERS,
    })
    expect(verdict).toEqual({ ok: true })
    expect(JSON.parse(sent!.init.body as string)).toEqual({ trigger: "deploy" })
  })

  it("is called after the health check and never fails the deploy", () => {
    const deploy = readFileSync(join(root, "infra", "deploy.sh"), "utf8")
    const live = deploy.indexOf('log "web is live at $sha"')
    expect(deploy.indexOf("notify_indexnow", live)).toBeGreaterThan(live)
    expect(deploy).toMatch(/notify_indexnow\(\) \{[\s\S]*?return 0\n\}/)
  })
})
