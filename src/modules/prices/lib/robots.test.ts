import { describe, expect, it } from "vitest"
import { isAllowed, parseRobots, patternMatches } from "./robots"

const TOKEN = "AnwarOSPriceWatch"

describe("robots.txt", () => {
  const robots = parseRobots(`
# A shop's robots.txt
User-agent: *
Disallow: /search
Disallow: /*?sort=
Allow: /search/help
Disallow: /cart$

User-agent: BadBot
User-agent: OtherBot
Disallow: /
`)

  it("follows the * group when none names us", () => {
    expect(isAllowed(robots, TOKEN, "/sony-wh-1000xm6-d123.htm")).toBe(true)
    expect(isAllowed(robots, TOKEN, "/search?q=sony")).toBe(false)
    expect(isAllowed(robots, TOKEN, "/phones?sort=price")).toBe(false)
  })

  it("lets the longest rule win, and Allow win a tie", () => {
    expect(isAllowed(robots, TOKEN, "/search/help")).toBe(true)
    const tie = parseRobots("User-agent: *\nDisallow: /p\nAllow: /p")
    expect(isAllowed(tie, TOKEN, "/p/1")).toBe(true)
  })

  it("anchors $ at the end", () => {
    expect(isAllowed(robots, TOKEN, "/cart")).toBe(false)
    expect(isAllowed(robots, TOKEN, "/cart/items")).toBe(true)
  })

  it("uses only our own group when there is one (case-insensitive), with grouped user-agent lines", () => {
    const ours = parseRobots(`User-agent: *\nDisallow: /\n\nUser-agent: anwarospricewatch\nAllow: /products/\nDisallow: /`)
    expect(isAllowed(ours, TOKEN, "/products/1")).toBe(true)
    expect(isAllowed(ours, TOKEN, "/admin")).toBe(false)
    expect(isAllowed(robots, "otherbot", "/anything")).toBe(false)
  })

  it("allows everything with no file, an empty Disallow or no matching group, and always /robots.txt", () => {
    expect(isAllowed(parseRobots(""), TOKEN, "/x")).toBe(true)
    expect(isAllowed(parseRobots("User-agent: *\nDisallow:"), TOKEN, "/x")).toBe(true)
    expect(isAllowed(parseRobots("User-agent: Googlebot\nDisallow: /"), TOKEN, "/x")).toBe(true)
    expect(isAllowed(parseRobots("User-agent: *\nDisallow: /"), TOKEN, "/robots.txt")).toBe(true)
    expect(isAllowed(parseRobots("User-agent: *\nDisallow: /"), TOKEN, "/x")).toBe(false)
  })

  it("compares percent-encoded paths consistently", () => {
    const encoded = parseRobots("User-agent: *\nDisallow: /kategorie/sluchátka")
    expect(isAllowed(encoded, TOKEN, "/kategorie/sluch%C3%A1tka/sony")).toBe(false)
  })

  it("matches * wildcards", () => {
    expect(patternMatches("/*.pdf$", "/files/a.pdf")).toBe(true)
    expect(patternMatches("/*.pdf$", "/files/a.pdf?x=1")).toBe(false)
    expect(patternMatches("/a*b", "/a-x-b-y")).toBe(true)
    expect(patternMatches("/a.b", "/axb")).toBe(false)
  })
})
