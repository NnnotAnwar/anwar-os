import { describe, expect, it } from "vitest"
import { isPublicAddress, maskFeedUrl, normalizeFeedUrl } from "./net"

describe("isPublicAddress", () => {
  it("allows public addresses", () => {
    for (const ip of ["8.8.8.8", "104.18.32.7", "2a00:1450:4001:82a::200e", "::ffff:8.8.4.4"]) expect(isPublicAddress(ip)).toBe(true)
  })
  it("refuses loopback, private, link-local, metadata, reserved and garbage", () => {
    for (const ip of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.5",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fd00::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.8",
      "localhost",
      "not-an-ip",
    ])
      expect(isPublicAddress(ip), ip).toBe(false)
  })
})

describe("normalizeFeedUrl", () => {
  it("turns webcal into https and keeps the token", () => {
    expect(normalizeFeedUrl(" webcal://calendar.example.com/feed.ics?token=abc#x ")).toEqual({ url: "https://calendar.example.com/feed.ics?token=abc" })
    expect(normalizeFeedUrl("https://xyz.supabase.co/functions/v1/calendar-feed?token=ab12")).toEqual({
      url: "https://xyz.supabase.co/functions/v1/calendar-feed?token=ab12",
    })
  })
  it("refuses http, IPs, local names, credentials, odd ports and junk", () => {
    for (const bad of ["http://example.com/a.ics", "https://10.0.0.1/a.ics", "https://[::1]/a", "https://localhost/a", "https://u:p@example.com/a", "https://example.com:8443/a", "nonsense"])
      expect("error" in normalizeFeedUrl(bad), bad).toBe(true)
  })
})

describe("maskFeedUrl", () => {
  it("never shows the query", () => {
    expect(maskFeedUrl("https://xyz.supabase.co/functions/v1/calendar-feed?token=secret")).toBe("xyz.supabase.co/functions/v1/calendar-f…?…")
    expect(maskFeedUrl("https://cal.example.com/a.ics")).toBe("cal.example.com/a.ics")
  })
})
