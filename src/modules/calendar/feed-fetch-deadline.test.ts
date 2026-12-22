import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
// Plain HTTP stands in for HTTPS: the request logic is the same, and an IP
// address skips the (public-only) DNS lookup.
vi.mock("node:https", () => ({
  default: { request: (url: string, options: http.RequestOptions, cb: () => void) => http.request(url.replace(/^https:/, "http:"), options, cb) },
}))

const { fetchFeed } = await import("./feed-fetch")

let server: http.Server | null = null
afterEach(() => {
  server?.closeAllConnections()
  server?.close()
  server = null
})

it("gives up on a feed that trickles a byte at a time (the socket timeout alone never fires)", async () => {
  server = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/calendar" })
    res.write("BEGIN:VCALENDAR\r\n")
    const drip = setInterval(() => res.write("X"), 50)
    res.on("close", () => clearInterval(drip))
  })
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo

  const started = Date.now()
  await expect(fetchFeed(`https://127.0.0.1:${port}/cal.ics`, null, 500)).rejects.toThrow(/didn't answer in time/)
  expect(Date.now() - started).toBeLessThan(2000)
})
