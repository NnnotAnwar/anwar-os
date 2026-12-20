// The morning brief's AI "Plan for today" against Postgres, with a stand-in
// for Claude (no network, no real key): written once a day and cached in
// osbot_brief_plans (RLS), read again on Refresh, skipped when switched off,
// over the monthly AI budget, slow or failing, and logged as kind "plan".
// Plans are written as test users, so the real owner's brief and usage are
// never touched. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: vi.fn(async () => {}),
}))

const SECRET = `plan-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"
process.env.ANTHROPIC_API_KEY = "test-key-not-real"
delete process.env.ASSISTANT_MONTHLY_LIMIT_USD
delete process.env.ASSISTANT_MODEL

const { actAs } = await import("@/core/auth")
const { setClaudeClientForTests } = await import("@/lib/claude")
const { briefPlan, settleBriefPlans, PLAN_MAX_ATTEMPTS } = await import("@/modules/osbot/brief-plan")
const { morningBrief } = await import("@/modules/osbot/brief")
const routes = await import("@/modules/osbot/brief-routes")
const { todayIn } = await import("@/modules/budget/lib/dates")
type PlanFacts = import("@/modules/osbot/lib/plan").PlanFacts

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-plan-alice-${run}`
const bob = `test-plan-bob-${run}`
const TZ = "Europe/Prague"
const viewer = (id: string, name: string) => ({
  id,
  email: `${id}@test.local`,
  role: "owner" as const,
  displayName: name,
  isAnonymous: false,
  twoFactorEnabled: false,
  timezone: TZ,
  locale: "en",
})
const aliceViewer = viewer(alice, "Alice")
// The signed route acts as the site owner; on a fresh database (CI) there is
// none, so it gets a stand-in owner, removed afterwards.
let owner = ""
let createdOwner = false
let savedOwnerSettings: Record<string, unknown> | undefined

const FACTS: PlanFacts = {
  label: "Wednesday 25 Nov",
  now: "07:58",
  timezone: TZ,
  weather: null,
  events: [{ time: "09:00 – 17:00", title: "Work shift", location: "" }],
  tasks: [{ title: "Call the bank", time: null }],
  tasksToday: 1,
  overdue: [],
  overdueCount: 0,
  habits: [],
  money: [],
  payments: [],
}
const PLAN = "Call the bank before the shift.\nStretch on the lunch break."
const USAGE = { input_tokens: 800, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

/**
 * A scripted Claude: each call takes the next step (text, an error, or a slow
 * text that comes after `delayMs`, or only once `until` resolves).
 */
function claude(...steps: (string | Error | { text: string; delayMs?: number; until?: Promise<void> })[]) {
  const create = vi.fn(async () => {
    const step = steps.shift() ?? PLAN
    if (step instanceof Error) throw step
    if (typeof step === "object" && step.delayMs) await new Promise((r) => setTimeout(r, step.delayMs))
    if (typeof step === "object" && step.until) await step.until
    const text = typeof step === "string" ? step : step.text
    return { model: "claude-sonnet-5-5", stop_reason: "end_turn", usage: USAGE, content: [{ type: "text", text }] }
  })
  setClaudeClientForTests({ beta: { messages: { create } } })
  return create
}

let dayN = 0
/** A fresh day per test, so tests don't share a cached plan. */
const nextDay = () => `2031-01-${String(++dayN).padStart(2, "0")}`

const plan = (day: string, over: { enabled?: boolean; waitMs?: number } = {}) =>
  actAs(aliceViewer, () => briefPlan(FACTS, { day, enabled: true, timezone: TZ, ...over }))
const rowOf = async (day: string) =>
  (await admin<{ plan: string | null; attempts: number }[]>`
    select plan, attempts from osbot_brief_plans where owner_id = ${alice} and day = ${day}`)[0]
/** Moves a claim's last attempt 10 minutes back (the updated_at trigger is skipped for this one update). */
const tenMinutesLater = (day: string) =>
  admin.begin(async (sql) => {
    await sql`set local session_replication_role = replica`
    await sql`update osbot_brief_plans set updated_at = now() - interval '10 minutes' where owner_id = ${alice} and day = ${day}`
  })
const planUsage = async () =>
  Number((await admin`select count(*)::int as n from assistant_usage where owner_id = ${alice} and kind = 'plan'`)[0]!.n)

beforeAll(async () => {
  for (const id of [alice, bob]) {
    await admin`insert into auth."user" (id, name, email, email_verified, timezone) values (${id}, ${id}, ${`${id}@test.local`}, true, ${TZ})`
  }
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) owner = row.id
  else {
    owner = `test-plan-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  ;[savedOwnerSettings] = await admin`select * from osbot_settings where owner_id = ${owner}`
})

beforeEach(() => {
  delete process.env.ASSISTANT_MONTHLY_LIMIT_USD
  process.env.ANTHROPIC_API_KEY = "test-key-not-real"
})

afterAll(async () => {
  await settleBriefPlans()
  setClaudeClientForTests(null)
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.ASSISTANT_MONTHLY_LIMIT_USD
  await admin`delete from osbot_settings where owner_id = ${owner}`
  if (savedOwnerSettings) await admin`insert into osbot_settings ${admin(savedOwnerSettings)}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  // Cascades: osbot_brief_plans, osbot_settings, assistant_usage.
  await admin`delete from auth."user" where id in (${alice}, ${bob})`
  await Promise.all([admin.end(), app.end()])
})

describe("the brief's plan", () => {
  it("is written once a day and read from the cache after that (Refresh, /brief, the 08:00 send)", async () => {
    const create = claude(PLAN, "A different plan")
    const day = nextDay()
    expect(await plan(day)).toBe(PLAN)
    expect(await plan(day)).toBe(PLAN)
    expect(await plan(day)).toBe(PLAN)
    expect(create).toHaveBeenCalledTimes(1)
    expect(await rowOf(day)).toEqual({ plan: PLAN, attempts: 1 })
    expect(await planUsage()).toBe(1)
    const [usage] = await admin`select model, input_tokens, output_tokens, cost_micro_usd::int as cost from assistant_usage where owner_id = ${alice} and kind = 'plan'`
    // Sonnet 5.5: 800 × $2 + 60 × $10 per million tokens.
    expect(usage).toEqual({ model: "claude-sonnet-5-5", input_tokens: 800, output_tokens: 60, cost: 2200 })
  })

  it("rides on the brief itself: morningBrief carries it and a refresh doesn't call Claude again", async () => {
    const create = claude("Shift at nine: bank call first.")
    const first = await actAs(aliceViewer, () => morningBrief(TZ))
    const again = await actAs(aliceViewer, () => morningBrief(TZ))
    expect(first.plan).toBe("Shift at nine: bank call first.")
    expect(again.plan).toBe(first.plan)
    expect(create).toHaveBeenCalledTimes(1)
    expect(await rowOf(todayIn(TZ))).toMatchObject({ plan: first.plan })
    // The facts went in delimited, as data.
    const [body] = create.mock.calls[0] as unknown as [{ messages: { content: string }[] }]
    expect(body.messages[0]!.content).toMatch(/^<brief_data>\n[\s\S]*\n<\/brief_data>/)
  })

  it("is skipped when switched off in Settings, and without an API key", async () => {
    const create = claude()
    await admin`insert into osbot_settings (owner_id, brief_plan) values (${alice}, false)
                on conflict (owner_id) do update set brief_plan = false`
    const brief = await actAs(aliceViewer, () => morningBrief(TZ))
    expect(brief.plan).toBeNull()
    await admin`update osbot_settings set brief_plan = true where owner_id = ${alice}`

    delete process.env.ANTHROPIC_API_KEY
    const day = nextDay()
    expect(await plan(day)).toBeNull()
    expect(create).not.toHaveBeenCalled()
    expect(await rowOf(day)).toBeUndefined()
  })

  it("is skipped over the monthly AI budget, without claiming the day", async () => {
    const create = claude()
    process.env.ASSISTANT_MONTHLY_LIMIT_USD = "0.01"
    await admin`insert into assistant_usage (owner_id, kind, model, cost_micro_usd) values (${alice}, 'chat', 'claude-sonnet-5-5', 20000)`
    const day = nextDay()
    expect(await plan(day)).toBeNull()
    expect(create).not.toHaveBeenCalled()
    expect(await rowOf(day)).toBeUndefined()
    await admin`delete from assistant_usage where owner_id = ${alice} and kind = 'chat'`
  })

  it("a failed call is no plan; it is tried again only after a pause, and at most a few times a day", async () => {
    const create = claude(new Error("429 rate_limit_error"), new Error("500 overloaded"), new Error("timeout"), PLAN)
    const day = nextDay()
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(await plan(day)).toBeNull()
    expect(await rowOf(day)).toEqual({ plan: null, attempts: 1 })
    // Refresh right away: no second call.
    expect(await plan(day)).toBeNull()
    expect(create).toHaveBeenCalledTimes(1)
    // Minutes later: one more try each time, up to the daily cap.
    for (let attempt = 2; attempt <= PLAN_MAX_ATTEMPTS; attempt++) {
      await tenMinutesLater(day)
      expect(await plan(day)).toBeNull()
      expect(await rowOf(day)).toEqual({ plan: null, attempts: attempt })
    }
    await tenMinutesLater(day)
    expect(await plan(day)).toBeNull()
    expect(create).toHaveBeenCalledTimes(PLAN_MAX_ATTEMPTS)
    warn.mockRestore()
  })

  it("a slow answer doesn't hold up the brief, and is there on the next Refresh", async () => {
    // Claude answers only when told to, after the brief: had the brief waited
    // for it, this test would hang instead (no stopwatch, so a busy machine
    // can't fail it).
    let answer = () => {}
    const create = claude({ text: PLAN, until: new Promise<void>((resolve) => (answer = resolve)) })
    const day = nextDay()
    expect(await plan(day, { waitMs: 50 })).toBeNull()
    answer()
    await settleBriefPlans()
    expect(await plan(day)).toBe(PLAN)
    expect(create).toHaveBeenCalledTimes(1)
    expect(await rowOf(day)).toEqual({ plan: PLAN, attempts: 1 })
  })

  it("two briefs at once make one call", async () => {
    const create = claude({ text: PLAN, delayMs: 100 })
    const day = nextDay()
    const [a, b] = await Promise.all([plan(day), plan(day)])
    expect([a, b].filter(Boolean)).toEqual([PLAN])
    expect(create).toHaveBeenCalledTimes(1)
  })

  it("each user sees only their own plans (RLS), and old days are pruned", async () => {
    claude()
    const old = "2030-11-01"
    await admin`insert into osbot_brief_plans (owner_id, day, plan) values (${alice}, ${old}, 'Old plan')`
    const day = nextDay()
    expect(await plan(day)).toBe(PLAN)
    expect(await rowOf(old)).toBeUndefined()

    const asBob = await app.begin(async (sql) => {
      await sql`select set_config('app.user_id', ${bob}, true)`
      const seen = await sql`select count(*)::int as n from osbot_brief_plans where owner_id = ${alice}`
      const changed = await sql`update osbot_brief_plans set plan = 'hijacked' where owner_id = ${alice}`
      return { seen: seen[0]!.n, changed: changed.count }
    })
    expect(asBob).toEqual({ seen: 0, changed: 0 })
    const anon = await app`select count(*)::int as n from osbot_brief_plans`
    expect(anon[0]!.n).toBe(0)
  })
})

describe("the signed brief route (as the site owner)", () => {
  it("carries plan: null when the owner switched it off, without calling Claude", async () => {
    const create = claude()
    await admin`insert into osbot_settings (owner_id, brief_plan) values (${owner}, false)
                on conflict (owner_id) do update set brief_plan = false`
    const path = "/api/internal/osbot/brief"
    const response = await routes.briefGET(
      new Request(`http://127.0.0.1:3303${path}`, { headers: signedHeaders(SECRET, { method: "GET", path, body: "" }) }),
    )
    expect(response.status).toBe(200)
    const json = (await response.json()) as { plan: unknown }
    expect(json.plan).toBeNull()
    expect(create).not.toHaveBeenCalled()
  })
})
