import { readFileSync } from "node:fs"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { isPublicAddress, type GuardPolicy, type LookupAll } from "@/modules/links/url-guard"
import { BOT_TOKEN, checkPage, clearRobotsCache, currencyFromHost, userAgent, type CheckDeps } from "./fetch"

// Local servers stand in for shops; fake DNS gives them names. No real network.
const fixture = (name: string) => readFileSync(new URL(`./lib/fixtures/${name}.html`, import.meta.url), "utf8")
const policy: GuardPolicy = { isAllowedAddress: (ip) => ip === "127.0.0.1" || isPublicAddress(ip), allowedPorts: null }
const lookupAll: LookupAll = async (host) => {
  if (host.endsWith(".shop.example.com")) return [{ address: "127.0.0.1", family: 4 }]
  if (host === "inside.example.com") return [{ address: "10.1.2.3", family: 4 }]
  throw new Error("ENOTFOUND")
}

let server: Server
let port = 0
let robotsBody: string | null = null
let robotsStatus = 200
const seen: { path: string; host: string; ua: string }[] = []

beforeAll(async () => {
  server = createServer((req, res) => {
    const path = req.url ?? "/"
    seen.push({ path, host: String(req.headers.host).split(":")[0]!, ua: String(req.headers["user-agent"]) })
    if (path === "/robots.txt") {
      if (robotsBody === null) return void res.writeHead(robotsStatus).end()
      return void res.writeHead(200, { "content-type": "text/plain" }).end(robotsBody)
    }
    const pages: Record<string, [number, string]> = {
      "/sony": [200, fixture("jsonld-offer")],
      "/kallax": [200, fixture("meta-tags")],
      "/mouse": [200, fixture("no-structured-data")],
      "/walled": [403, "<html><title>Just a moment...</title></html>"],
      "/busy": [503, "busy"],
      "/gone": [404, "nope"],
      "/no-currency": [200, `<script type="application/ld+json">{"@type":"Product","name":"Pen","offers":{"price":"25"}}</script>`],
    }
    const page = pages[path.split("?")[0]!]
    if (!page) return void res.writeHead(500).end()
    res.writeHead(page[0], { "content-type": "text/html; charset=utf-8" }).end(page[1])
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

beforeEach(() => {
  clearRobotsCache()
  seen.length = 0
  robotsBody = "User-agent: *\nDisallow: /search\n"
  robotsStatus = 200
})

const deps: CheckDeps = { policy, lookupAll, site: "https://os.example.org" }
const url = (path: string, host = "www.shop.example.com") => `http://${host}:${port}${path}`

describe("checkPage", () => {
  it("asks robots.txt first, then reads the JSON-LD price, saying who it is", async () => {
    const check = await checkPage(url("/sony"), deps)
    expect(check.outcome).toEqual({ kind: "ok" })
    expect(check.product).toMatchObject({ priceMinor: 799000, currency: "CZK", availability: "in_stock" })
    expect(seen.map((s) => s.path)).toEqual(["/robots.txt", "/sony"])
    expect(new Set(seen.map((s) => s.ua))).toEqual(new Set([userAgent("https://os.example.org")]))
    expect(seen[0]!.ua).toMatch(/^AnwarOSPriceWatch\/1\.0 \(\+https:\/\/os\.example\.org; /)
  })

  it("caches robots.txt per site", async () => {
    await checkPage(url("/sony"), deps)
    await checkPage(url("/kallax"), deps)
    expect(seen.map((s) => s.path)).toEqual(["/robots.txt", "/sony", "/kallax"])
  })

  it("doesn't fetch a page robots.txt disallows, for us or for everyone", async () => {
    robotsBody = `User-agent: *\nAllow: /\n\nUser-agent: ${BOT_TOKEN}\nDisallow: /sony`
    const check = await checkPage(url("/sony"), deps)
    expect(check.outcome).toEqual({ kind: "robots" })
    expect(seen.map((s) => s.path)).toEqual(["/robots.txt"])
  })

  it("takes a missing robots.txt as no rules, an unreachable one as 'not now'", async () => {
    robotsBody = null
    robotsStatus = 404
    expect((await checkPage(url("/sony"), deps)).outcome).toEqual({ kind: "ok" })
    clearRobotsCache()
    robotsStatus = 503
    seen.length = 0
    expect((await checkPage(url("/sony"), deps)).outcome).toEqual({ kind: "error" })
    expect(seen.map((s) => s.path)).toEqual(["/robots.txt"])
  })

  it("reports a bot wall as blocked and a page without structured data as no price, never working around them", async () => {
    expect((await checkPage(url("/walled"), deps)).outcome).toEqual({ kind: "blocked" })
    const mouse = await checkPage(url("/mouse"), deps)
    expect(mouse.outcome).toEqual({ kind: "no-price" })
    expect(mouse.product).toMatchObject({ title: "Wireless mouse", priceMinor: null })
    // One request per page: no retries with another User-Agent.
    expect(seen.filter((s) => s.path === "/walled")).toHaveLength(1)
  })

  it("treats 5xx and a host that doesn't resolve as transient, 404 as gone", async () => {
    expect((await checkPage(url("/busy"), deps)).outcome).toEqual({ kind: "error" })
    expect((await checkPage(url("/gone"), deps)).outcome).toEqual({ kind: "not-found" })
    expect((await checkPage("https://www.nowhere.example.org/x", deps)).outcome).toEqual({ kind: "error" })
  })

  it("refuses private addresses and odd links before any request", async () => {
    expect((await checkPage(`http://inside.example.com:${port}/sony`, deps)).outcome).toEqual({ kind: "invalid" })
    expect((await checkPage("ftp://www.shop.example.com/x", deps)).outcome).toEqual({ kind: "invalid" })
    expect((await checkPage(url("/sony"), { lookupAll })).outcome).toEqual({ kind: "invalid" })
    expect(seen).toEqual([])
  })

  it("fills a missing currency from a national domain only", async () => {
    expect(currencyFromHost("https://www.example.cz/x")).toBe("CZK")
    expect(currencyFromHost("https://www.example.com/x")).toBeNull()
    expect((await checkPage(url("/no-currency"), deps)).outcome).toEqual({ kind: "no-price" })
  })
})
