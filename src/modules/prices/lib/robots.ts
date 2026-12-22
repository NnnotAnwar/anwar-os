// robots.txt (RFC 9309), pure: parse a file once, then ask whether a path may
// be fetched by our product token. The groups for our token if there are any,
// else the "*" groups; the longest matching rule wins and Allow wins a tie;
// `*` and a trailing `$` work as in the RFC. No file (404) means everything is
// allowed; the fetcher (../fetch.ts) decides what an unreachable file means.

export type RobotsRule = { allow: boolean; pattern: string }
export type Robots = { groups: { agents: string[]; rules: RobotsRule[] }[] }

/** robots.txt files are capped at 500 KiB by the RFC; the rest is ignored. */
export const ROBOTS_MAX_BYTES = 500 * 1024

export function parseRobots(text: string): Robots {
  const groups: Robots["groups"] = []
  let current: { agents: string[]; rules: RobotsRule[] } | null = null
  let lastWasAgent = false
  for (const raw of text.slice(0, ROBOTS_MAX_BYTES).split(/\r\n|\r|\n/)) {
    const line = raw.replace(/#.*$/, "").trim()
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]!.toLowerCase()
    const value = m[2]!.trim()
    if (key === "user-agent") {
      // Consecutive user-agent lines share one group.
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current) continue
    if (key === "allow" || key === "disallow") {
      // An empty Disallow allows everything: it isn't a rule.
      if (value === "") continue
      current.rules.push({ allow: key === "allow", pattern: value })
    }
  }
  return { groups }
}

/** Does `pattern` match the start of `path`? `*` is any run of characters, a final `$` anchors the end. */
export function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith("$")
  const body = anchored ? pattern.slice(0, -1) : pattern
  const re = body.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")
  return new RegExp(`^${re}${anchored ? "$" : ""}`).test(path)
}

function normalise(path: string) {
  // Compare percent-encoded forms the same way: upper-case escapes, and
  // characters that needn't be escaped spelled as themselves.
  try {
    return encodeURI(decodeURI(path))
  } catch {
    return path
  }
}

/** May `token` fetch `pathAndQuery` ("/product/123?x=1")? */
export function isAllowed(robots: Robots, token: string, pathAndQuery: string): boolean {
  const path = normalise(pathAndQuery || "/")
  if (path === "/robots.txt") return true
  const name = token.toLowerCase()
  let groups = robots.groups.filter((g) => g.agents.includes(name))
  if (!groups.length) groups = robots.groups.filter((g) => g.agents.includes("*"))
  let best: RobotsRule | null = null
  for (const rule of groups.flatMap((g) => g.rules)) {
    const pattern = normalise(rule.pattern)
    if (!patternMatches(pattern, path)) continue
    if (!best || pattern.length > normalise(best.pattern).length || (pattern.length === normalise(best.pattern).length && rule.allow)) best = rule
  }
  return best ? best.allow : true
}
