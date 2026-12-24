import cronstrue from "cronstrue"
import { z } from "zod"
import type { AppErrorGroup, Incident, Job, SecurityCheck, ShiftellaHealth, UptimeDay, UptimeTarget } from "./shiftella-health"

// Reads the answer of Shiftella's `usage-export?view=health`. The error texts in
// it come from an endpoint anyone can call, so they're cleaned and cut here and
// only ever rendered as text. Lists are read item by item: one odd entry is left
// out instead of blanking the page.

// Control characters (tab and newline stay), and the marks that turn the
// direction of the text around them.
const UNSAFE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200E\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g

export function plainText(value: unknown, max: number): string {
  if (typeof value !== "string") return ""
  // Cut before cleaning too, so a huge text costs nothing.
  const clean = value.slice(0, max * 2).replace(/\r\n?/g, "\n").replace(UNSAFE, "").trim()
  if (clean.length <= max && value.length <= max * 2) return clean
  // Not through the middle of an emoji.
  return `${clean.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…`
}

const text = (max: number) => z.unknown().transform((v) => plainText(v, max))
const required = (max: number) => z.string().transform((v) => plainText(v, max)).pipe(z.string().min(1))
const optional = (max: number) => z.unknown().transform((v) => plainText(v, max) || null)

/** Any timestamp Postgres writes → ISO in UTC with milliseconds, which every browser reads. */
const instant = z.string().max(40).transform((v, ctx) => {
  const at = Date.parse(v)
  if (Number.isFinite(at)) return new Date(at).toISOString()
  ctx.addIssue({ code: "custom", message: "not a timestamp" })
  return z.NEVER
})
const maybeInstant = instant.nullable().catch(null)
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const count = z.number().int().nonnegative()
const ms = z.number().nonnegative().transform(Math.round).nullable().catch(null)

/** The items that read well, at most `max`; the rest are left out. */
function items<S extends z.ZodType>(schema: S, value: unknown, max: number): { good: z.output<S>[]; bad: number } {
  const list = Array.isArray(value) ? value.slice(0, max) : []
  const good: z.output<S>[] = []
  for (const item of list) {
    const parsed = schema.safeParse(item)
    if (parsed.success) good.push(parsed.data)
  }
  return { good, bad: list.length - good.length }
}

const strings = (maxItems: number, maxLength: number) =>
  z.unknown().transform((v) => (Array.isArray(v) ? v.slice(0, maxItems).map((s) => plainText(s, maxLength)).filter(Boolean) : []))

const MAX_DAYS = 100

const uptimeDay = z
  .object({ day, checks: count, failed: count, avg_ms: ms })
  .transform((d): UptimeDay => ({ day: d.day, checks: d.checks, failed: Math.min(d.failed, d.checks), avgMs: d.avg_ms }))

// `up` must be a real boolean: a target that doesn't say is left out, and its row reads "No fresh data".
const target = z
  .object({ target: required(40), up: z.boolean(), down_since: maybeInstant, last_at: maybeInstant, last_ms: ms, last_error: optional(300), days: z.unknown() })
  .transform((t): UptimeTarget => ({
    target: t.target,
    up: t.up,
    downSince: t.down_since,
    lastAt: t.last_at,
    lastMs: t.last_ms,
    lastError: t.last_error,
    days: items(uptimeDay, t.days, MAX_DAYS).good,
  }))

const incident = z
  .object({ target: required(40), started_at: instant, ended_at: instant.nullable(), error: optional(300) })
  .transform((i): Incident => ({ target: i.target, startedAt: i.started_at, endedAt: i.ended_at, error: i.error }))

const errorGroup = z
  .object({
    fingerprint: text(64),
    kind: z.enum(["render", "uncaught", "rejection", "action", "other"]).catch("other"),
    name: text(80),
    message: text(500),
    stack: text(3000),
    route: text(160),
    platforms: strings(5, 20),
    versions: strings(20, 20),
    systems: strings(20, 40),
    count,
    first_at: maybeInstant,
    last_at: instant,
  })
  .refine((g) => g.name || g.message)
  .transform((g): AppErrorGroup => ({
    fingerprint: g.fingerprint,
    kind: g.kind,
    name: g.name,
    message: g.message,
    stack: g.stack,
    route: g.route,
    platforms: g.platforms,
    versions: g.versions,
    systems: g.systems,
    count: g.count,
    firstAt: g.first_at,
    lastAt: g.last_at,
  }))

/** "*\/5 * * * *" → "Every 5 minutes"; null for pg_cron's own forms ("30 seconds"). */
export function describeSchedule(schedule: string): string | null {
  try {
    return cronstrue.toString(schedule, { use24HourTimeFormat: true, throwExceptionOnParseError: true })
  } catch {
    return null
  }
}

const job = z
  .object({ name: required(80), schedule: text(60), active: z.boolean(), last_at: maybeInstant, last_status: optional(20), failed_24h: count.catch(0) })
  .transform((j): Job => ({
    name: j.name,
    schedule: j.schedule,
    scheduleText: describeSchedule(j.schedule),
    active: j.active,
    lastAt: j.last_at,
    lastStatus: j.last_status,
    failed24h: j.failed_24h,
  }))

const MAX_FINDINGS = 50
const securityCheck = z
  .object({ id: text(40), label: text(120), ok: z.boolean(), findings: strings(MAX_FINDINGS, 300) })
  // Fine only when it says so and names nothing.
  .transform((c): SecurityCheck => ({ id: c.id, label: c.label || c.id || "Unnamed check", ok: c.ok && c.findings.length === 0, findings: c.findings }))

const part = z.record(z.string(), z.unknown())
const answer = z.object({
  generated_at: maybeInstant,
  uptime: part.nullish(),
  errors: part.nullish().catch(null),
  jobs: z.array(z.unknown()).nullish().catch(null),
  security: part.nullish().catch(null),
})

/**
 * The health answer; null when it has no `uptime`: the export before Shiftella's
 * next release ignores `view` and answers with the app opens. Throws on anything
 * that isn't an answer at all.
 */
export function parseHealth(json: unknown): ShiftellaHealth | null {
  const a = answer.parse(json)
  if (!a.uptime) return null

  const groups = a.errors ? items(errorGroup, a.errors.groups, 100) : null
  const checks = a.security ? items(securityCheck, a.security.checks, 30) : null
  // A check that can't be read is not a passed one.
  const unread: SecurityCheck[] = checks?.bad ? [{ id: "unreadable", label: `${checks.bad} more couldn't be read`, ok: false, findings: [] }] : []
  const interval = z.number().positive().max(60).catch(5).parse(a.uptime.interval_minutes)

  return {
    generatedAt: a.generated_at,
    intervalMinutes: interval,
    targets: items(target, a.uptime.targets, 10).good,
    incidents: items(incident, a.uptime.incidents, 50).good,
    errors: a.errors && groups ? { days: items(z.object({ day, count }), a.errors.days, MAX_DAYS).good, groups: groups.good, unreadable: groups.bad } : null,
    jobs: a.jobs ? items(job, a.jobs, 60).good : null,
    security: a.security && checks ? { checkedAt: maybeInstant.parse(a.security.checked_at ?? null), checks: [...checks.good, ...unread] } : null,
  }
}
