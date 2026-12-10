import "server-only"
import type Anthropic from "@anthropic-ai/sdk"
import { and, eq, lt, sql } from "drizzle-orm"
import { recordUsage } from "@/core/ai-usage"
import { asViewer } from "@/core/auth"
import { osbotBriefPlans } from "@/db/schema"
import { claudeClient, claudeConfig } from "@/lib/claude"
import { FALLBACK_BETA } from "@/modules/assistant/engine"
import { overMonthlyLimit } from "@/modules/assistant/limits"
import { cleanPlan, PLAN_SYSTEM, planPrompt, type PlanFacts } from "./lib/plan"

// The morning brief's AI "Plan for today" (Settings → Telegram, on by default
// when ANTHROPIC_API_KEY is set). Runs inside the brief request, in actAs(owner).
//
//   cached plan for today? ─▶ use it (Refresh, /brief, the scheduled send)
//   off / no key / over ASSISTANT_MONTHLY_LIMIT_USD / day already claimed ─▶ no plan
//   claim the day (osbot_brief_plans) ─▶ one Claude call, low effort, ≤ 400 tokens
//
// The brief waits at most PLAN_WAIT_MS for it. A slower answer keeps going in
// the background (the server is a long-lived Node process): it is still saved
// and logged, so the next Refresh shows it. Any failure is "no plan": the plan
// never breaks or holds up the brief.

/** How long the brief waits for Claude (osbot gives the whole request 20 s). */
export const PLAN_WAIT_MS = 6_000
/** The call itself gives up after this, no retries (the SDK would retry 429/5xx twice). */
const PLAN_TIMEOUT_MS = 30_000
const MAX_TOKENS = 400
/** Attempts per day, and the pause before a failed one may be tried again. */
export const PLAN_MAX_ATTEMPTS = 3
const RETRY_AFTER_MINUTES = 5
const KEEP_DAYS = 30

const inFlight = new Set<Promise<unknown>>()

/** Tests only: waits for plans still being written after the brief answered. */
export async function settleBriefPlans() {
  await Promise.all([...inFlight])
}

/** Today's plan from the cache, or null. */
async function cachedPlan(day: string) {
  const [row] = await asViewer((tx) =>
    tx.select({ plan: osbotBriefPlans.plan }).from(osbotBriefPlans).where(eq(osbotBriefPlans.day, day)),
  )
  return row?.plan ?? null
}

/**
 * Claims the day for one Claude call: the first request inserts the row, a
 * later one only after a failed attempt (no plan) that is a few minutes old,
 * at most PLAN_MAX_ATTEMPTS a day. Atomic, so two briefs at once make one call.
 */
async function claimDay(day: string): Promise<boolean> {
  return asViewer(async (tx) => {
    const claimed = await tx
      .insert(osbotBriefPlans)
      .values({ day })
      .onConflictDoUpdate({
        target: [osbotBriefPlans.ownerId, osbotBriefPlans.day],
        set: { attempts: sql`${osbotBriefPlans.attempts} + 1` },
        setWhere: and(
          sql`${osbotBriefPlans.plan} is null`,
          lt(osbotBriefPlans.attempts, PLAN_MAX_ATTEMPTS),
          lt(osbotBriefPlans.updatedAt, sql`now() - make_interval(mins => ${RETRY_AFTER_MINUTES})`),
        ),
      })
      .returning({ attempts: osbotBriefPlans.attempts })
    if (claimed[0]?.attempts === 1) {
      await tx.delete(osbotBriefPlans).where(lt(osbotBriefPlans.day, sql`${day}::date - ${KEEP_DAYS}::int`))
    }
    return claimed.length > 0
  })
}

async function savePlan(day: string, plan: string) {
  await asViewer((tx) => tx.update(osbotBriefPlans).set({ plan }).where(eq(osbotBriefPlans.day, day)))
}

/** One Claude call → the cleaned plan, or null. Logs the usage of every answer. */
export async function writePlan(client: Pick<Anthropic, "beta">, model: string, facts: PlanFacts): Promise<string | null> {
  const message = await client.beta.messages.create(
    {
      model,
      max_tokens: MAX_TOKENS,
      system: PLAN_SYSTEM,
      messages: [{ role: "user", content: planPrompt(facts) }],
      output_config: { effort: "low" },
      betas: [FALLBACK_BETA],
      fallbacks: "default",
    },
    { timeout: PLAN_TIMEOUT_MS, maxRetries: 0 },
  )
  await recordUsage({ kind: "plan", model: message.model || model, usage: message.usage })
  if (message.stop_reason === "refusal") return null
  const text = message.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n")
  return cleanPlan(text, { cut: message.stop_reason === "max_tokens" })
}

/**
 * Today's plan for the brief, or null. `day` is the owner's day (YYYY-MM-DD).
 * Never throws and never waits longer than `waitMs`.
 */
export async function briefPlan(
  facts: PlanFacts,
  { day, enabled, timezone, waitMs = PLAN_WAIT_MS }: { day: string; enabled: boolean; timezone: string; waitMs?: number },
): Promise<string | null> {
  if (!enabled) return null
  const config = claudeConfig()
  if (!config.apiKey) return null
  try {
    const cached = await cachedPlan(day)
    if (cached) return cached
    if (await overMonthlyLimit(config, timezone)) return null
    if (!(await claimDay(day))) return null
  } catch (error) {
    console.error("brief plan: cache", error)
    return null
  }

  const job = writePlan(claudeClient(), config.chatModel, facts)
    .then(async (plan) => {
      if (plan) await savePlan(day, plan)
      return plan
    })
    .catch((error: unknown) => {
      console.warn("brief plan: no plan today", error instanceof Error ? error.message : error)
      return null
    })
  inFlight.add(job)
  void job.finally(() => inFlight.delete(job))

  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), waitMs)
  })
  try {
    return await Promise.race([job, late])
  } finally {
    clearTimeout(timer)
  }
}
