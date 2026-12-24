import { describe, expect, it } from "vitest"
import {
  dayCells,
  errorDays,
  formatSpan,
  isFresh,
  jobState,
  sortJobs,
  targetRows,
  targetState,
  uptimePercent,
  uptimeSummary,
  type Job,
  type UptimeTarget,
} from "./shiftella-health"
import { describeSchedule, parseHealth, plainText } from "./shiftella-health-parse"

const NOW = Date.parse("2026-12-24T11:02:00Z") // 12:02 in Prague: 144 checks so far
const minutesAgo = (n: number) => new Date(NOW - n * 60_000).toISOString()

const group = (over: Record<string, unknown> = {}) => ({
  fingerprint: "abc",
  kind: "render",
  name: "TypeError",
  message: "x is undefined",
  stack: "at App (/assets/index.js:1:2)",
  route: "/shifts",
  platforms: ["android"],
  versions: ["1.18.0"],
  systems: null,
  count: 3,
  first_at: "2026-12-20T10:00:00.123456+00:00",
  last_at: "2026-12-24T10:00:00.123456+00:00",
  ...over,
})
const website = (over: Record<string, unknown> = {}) => ({
  target: "website",
  up: true,
  down_since: null,
  last_at: "2026-12-24T11:00:03.5+00:00",
  last_ms: 212,
  last_error: null,
  days: [{ day: "2026-12-23", checks: 288, failed: 0, avg_ms: 200 }],
  ...over,
})
const answer = (over: Record<string, unknown> = {}) => ({
  generated_at: "2026-12-24T11:01:00+00:00",
  from: "2026-11-25",
  to: "2026-12-24",
  uptime: { interval_minutes: 5, targets: [website()], incidents: [{ target: "website", started_at: "2026-12-22T08:00:00Z", ended_at: null, error: "HTTP 502, expected 200" }] },
  errors: { days: [{ day: "2026-12-24", count: 3 }], groups: [group()] },
  jobs: [{ name: "site-monitor", schedule: "*/5 * * * *", active: true, last_at: "2026-12-24T11:00:00Z", last_status: "succeeded", failed_24h: 0 }],
  security: { checked_at: "2026-12-24T11:01:00Z", ok: true, checks: [{ id: "rls_off", label: "Tables without row-level security", ok: true, findings: [] }] },
  ...over,
})

describe("parseHealth", () => {
  it("reads the agreed shape", () => {
    const h = parseHealth(answer())!
    expect(h.targets[0]).toMatchObject({ target: "website", up: true, lastAt: "2026-12-24T11:00:03.500Z", lastMs: 212 })
    expect(h.incidents[0]).toMatchObject({ target: "website", endedAt: null })
    expect(h.errors!.groups[0]).toMatchObject({ kind: "render", lastAt: "2026-12-24T10:00:00.123Z", systems: [] })
    expect(h.jobs![0]!.scheduleText).toBe("Every 5 minutes")
    expect(h.security!.checks).toHaveLength(1)
  })

  it("is null for the answer of the export before the health view", () => {
    expect(parseHealth({ generated_at: "2026-12-24T11:01:00Z", from: "a", to: "b", rows: [] })).toBeNull()
  })

  it("throws on what isn't an answer", () => {
    expect(() => parseHealth(null)).toThrow()
    expect(() => parseHealth("<html>")).toThrow()
    expect(() => parseHealth({ uptime: "fine" })).toThrow()
  })

  it("leaves out an odd error group and counts it, keeping the rest", () => {
    const h = parseHealth(answer({ errors: { days: [], groups: [group(), group({ count: "many" }), group({ last_at: "soon" }), group({ name: "", message: "" }), null] } }))!
    expect(h.errors!.groups).toHaveLength(1)
    expect(h.errors!.unreadable).toBe(4)
  })

  it("keeps a group of an unknown kind and with odd lists", () => {
    const h = parseHealth(answer({ errors: { days: [], groups: [group({ kind: "worker", platforms: "web", versions: [1, "1.18.0"], stack: null })] } }))!
    expect(h.errors!.groups[0]).toMatchObject({ kind: "other", platforms: [], versions: ["1.18.0"], stack: "" })
  })

  it("cuts long texts and long lists", () => {
    const h = parseHealth(
      answer({
        errors: {
          days: [],
          groups: Array.from({ length: 500 }, () => group({ name: "N".repeat(9_000), message: "m".repeat(90_000), stack: "s".repeat(90_000), route: "/".repeat(9_000), versions: Array(900).fill("9".repeat(900)) })),
        },
      }),
    )!
    expect(h.errors!.groups).toHaveLength(100)
    const g = h.errors!.groups[0]!
    expect(g.name).toHaveLength(80)
    expect(g.message).toHaveLength(500)
    expect(g.stack).toHaveLength(3000)
    expect(g.route).toHaveLength(160)
    expect(g.versions).toHaveLength(20)
    expect(g.versions[0]).toHaveLength(20)
  })

  it("tells a missing part from an empty one", () => {
    const h = parseHealth(answer({ errors: undefined, jobs: undefined, security: undefined }))!
    expect([h.errors, h.jobs, h.security]).toEqual([null, null, null])
    expect(parseHealth(answer({ errors: { days: [], groups: [] } }))!.errors).toEqual({ days: [], groups: [], unreadable: 0 })
  })

  it("doesn't take a target without a clear answer as up", () => {
    const h = parseHealth(answer({ uptime: { interval_minutes: 5, targets: [website({ up: "yes" })], incidents: [] } }))!
    expect(h.targets).toEqual([])
    expect(targetState(targetRows(h.targets)[0]!.target, NOW)).toBe("stale")
  })

  it("passes a security check only when it says so, names nothing and reads well", () => {
    const h = parseHealth(answer({ security: { checked_at: null, ok: true, checks: [{ id: "a", label: "A", ok: true, findings: ["public.x"] }, { id: "b" }] } }))!
    expect(h.security!.checks.map((c) => c.ok)).toEqual([false, false])
  })
})

describe("plainText", () => {
  it("drops control characters and marks that turn the text around", () => {
    expect(plainText("a\u0000b\u202Ec\u2066d\u001B[31m", 50)).toBe("abcd[31m")
    expect(plainText("one\r\ntwo\tthree", 50)).toBe("one\ntwo\tthree")
  })

  it("leaves markup as text and doesn't cut an emoji in half", () => {
    expect(plainText("<img src=x onerror=alert(1)>", 50)).toBe("<img src=x onerror=alert(1)>")
    expect(plainText("abc😀def", 5)).toBe("abc…")
    expect(plainText(42, 5)).toBe("")
  })
})

describe("describeSchedule", () => {
  it("puts cron into words and leaves pg_cron's own forms alone", () => {
    expect(describeSchedule("23 3 * * *")).toBe("At 03:23")
    expect(describeSchedule("30 seconds")).toBeNull()
  })
})

const target = (over: Partial<UptimeTarget> = {}): UptimeTarget => ({
  target: "website",
  up: true,
  downSince: null,
  lastAt: minutesAgo(2),
  lastMs: 200,
  lastError: null,
  days: [],
  ...over,
})

describe("freshness", () => {
  it("is up or down only on checks of the last 15 minutes", () => {
    expect(targetState(target(), NOW)).toBe("up")
    expect(targetState(target({ up: false }), NOW)).toBe("down")
    expect(targetState(target({ lastAt: minutesAgo(15) }), NOW)).toBe("up")
    expect(targetState(target({ lastAt: minutesAgo(16) }), NOW)).toBe("stale")
    expect(targetState(target({ up: false, lastAt: minutesAgo(16) }), NOW)).toBe("stale")
  })

  it("goes stale as time passes over the same answer", () => {
    const t = target()
    expect(targetState(t, NOW)).toBe("up")
    expect(targetState(t, NOW + 20 * 60_000)).toBe("stale")
  })

  it("doesn't trust a missing, broken or future time", () => {
    expect(targetState(undefined, NOW)).toBe("stale")
    expect(isFresh(null, NOW)).toBe(false)
    expect(isFresh("nonsense", NOW)).toBe(false)
    expect(isFresh(minutesAgo(-2), NOW)).toBe(true)
    expect(isFresh(minutesAgo(-60), NOW)).toBe(false)
  })

  it("keeps a row for a target missing from the answer", () => {
    const rows = targetRows([target({ target: "dev website" }), target({ target: "backend" })])
    expect(rows.map((r) => r.name)).toEqual(["website", "backend", "dev website"])
    expect(rows[0]!.target).toBeUndefined()
  })
})

describe("dayCells", () => {
  const d = (day: string, checks: number, failed = 0) => ({ day, checks, failed, avgMs: 200 })
  const state = (days: ReturnType<typeof d>[], day: string, now = NOW) => dayCells(days, now, 5).find((c) => c.day === day)!.state

  it("covers 30 days up to today, missing ones as gaps", () => {
    const cells = dayCells([d("2026-12-23", 288)], NOW, 5)
    expect(cells).toHaveLength(30)
    expect(cells[0]!.day).toBe("2026-11-25")
    expect(cells.at(-1)).toMatchObject({ day: "2026-12-24", today: true, expected: 144, state: "gap" })
    expect(cells.filter((c) => c.state === "ok").map((c) => c.day)).toEqual(["2026-12-23"])
  })

  it("calls a day with few checks a gap, unless something failed", () => {
    expect(state([d("2026-12-20", 40)], "2026-12-20")).toBe("gap")
    expect(state([d("2026-12-20", 280)], "2026-12-20")).toBe("ok")
    expect(state([d("2026-12-20", 40, 2)], "2026-12-20")).toBe("failed")
    expect(state([d("2026-12-20", 288, 1)], "2026-12-20")).toBe("failed")
  })

  it("measures today against the day so far", () => {
    expect(state([d("2026-12-24", 143)], "2026-12-24")).toBe("ok")
    expect(state([d("2026-12-24", 60)], "2026-12-24")).toBe("gap")
    const justAfterMidnight = Date.parse("2026-12-23T23:06:00Z")
    expect(state([d("2026-12-24", 1)], "2026-12-24", justAfterMidnight)).toBe("ok")
    expect(state([], "2026-12-24", justAfterMidnight)).toBe("gap")
  })

  it("counts today right on the day the clocks change", () => {
    // 29 March 2026, 05:00 in Prague: four hours since midnight, not five.
    const cells = dayCells([], Date.parse("2026-03-29T03:00:00Z"), 5)
    expect(cells.at(-1)!.expected).toBe(48)
  })

  it("gives no uptime before one whole day was watched", () => {
    expect(uptimeSummary(dayCells([d("2026-12-23", 40), d("2026-12-24", 143)], NOW, 5))).toEqual({ share: null, checks: 183, shortDays: 29 })
    expect(uptimeSummary(dayCells([], NOW, 5)).share).toBeNull()
  })

  it("sums the checks and says how many days are short", () => {
    const s = uptimeSummary(dayCells([d("2026-12-22", 288, 3), d("2026-12-23", 288), d("2026-12-24", 144)], NOW, 5))
    expect(s.share).toBeCloseTo(717 / 720)
    expect(s.shortDays).toBe(27)
  })
})

describe("uptimePercent", () => {
  it("never rounds up to 100%", () => {
    expect(uptimePercent(1)).toBe("100%")
    expect(uptimePercent(8639 / 8640)).toBe("99.98%")
    expect(uptimePercent(0.99999)).toBe("99.99%")
    expect(uptimePercent(0)).toBe("0%")
  })
})

describe("formatSpan", () => {
  it("takes the two largest units", () => {
    expect(formatSpan(10_000)).toBe("1 min")
    expect(formatSpan(65 * 60_000)).toBe("1 h 5 min")
    expect(formatSpan(120 * 60_000)).toBe("2 h")
    expect(formatSpan((52 * 60 + 7) * 60_000)).toBe("2 d 4 h")
  })
})

describe("errorDays", () => {
  it("fills the days without errors with zeros", () => {
    const days = errorDays([{ day: "2026-12-23", count: 4 }], NOW)
    expect(days).toHaveLength(30)
    expect(days.at(-1)).toEqual({ day: "2026-12-24", views: 0 })
    expect(days.at(-2)).toEqual({ day: "2026-12-23", views: 4 })
  })
})

describe("jobs", () => {
  const job = (over: Partial<Job>): Job => ({ name: "a", schedule: "* * * * *", scheduleText: null, active: true, lastAt: minutesAgo(1), lastStatus: "succeeded", failed24h: 0, ...over })

  it("tells failing, sometimes failing, paused and never run apart", () => {
    expect(jobState(job({}))).toBe("ok")
    expect(jobState(job({ lastStatus: "running" }))).toBe("ok")
    expect(jobState(job({ lastStatus: "failed", failed24h: 2 }))).toBe("failed")
    expect(jobState(job({ failed24h: 2 }))).toBe("flaky")
    expect(jobState(job({ active: false, lastStatus: "failed" }))).toBe("paused")
    expect(jobState(job({ lastAt: null, lastStatus: null }))).toBe("never")
  })

  it("puts the ones to look at first", () => {
    const sorted = sortJobs([job({ name: "ok" }), job({ name: "paused", active: false }), job({ name: "bad", lastStatus: "failed" })])
    expect(sorted.map((j) => j.name)).toEqual(["bad", "paused", "ok"])
  })
})
