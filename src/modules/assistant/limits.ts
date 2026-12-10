import "server-only"
import { monthlyUsage } from "@/core/ai-usage"
import type { Viewer } from "@/core/auth"
import { db } from "@/db"
import type { ClaudeConfig } from "@/lib/claude"
import { consumeRateLimit } from "@/lib/rate-limit"

// The checks every assistant turn passes, wherever it comes from (the web chat,
// osbot's /ask): a message rate limit shared by both, and the monthly budget
// (ASSISTANT_MONTHLY_LIMIT_USD). Each returns the sentence to show, or null.

const LIMITS = {
  burst: { window: 10 * 60, max: 30 },
  day: { window: 24 * 60 * 60, max: 300 },
}

export const DISABLED_MESSAGE = "Add ANTHROPIC_API_KEY on the server to switch the assistant on."

/** Counts one message against the viewer's limits; a refusal says when to try again. */
export async function rateLimited(viewer: Pick<Viewer, "id">): Promise<string | null> {
  for (const [name, rule] of Object.entries(LIMITS)) {
    const decision = await consumeRateLimit(db, `assistant-${name}:${viewer.id}`, rule)
    if (!decision.allowed) {
      const minutes = Math.max(1, Math.ceil((decision.retryAfter ?? 60) / 60))
      return `That's a lot of messages. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`
    }
  }
  return null
}

/** Refuses new turns once this month's estimated spend reaches the limit. Runs as the viewer. */
export async function overMonthlyLimit(config: Pick<ClaudeConfig, "monthlyLimitUsd">, timezone: string): Promise<string | null> {
  if (config.monthlyLimitUsd === null) return null
  const spent = (await monthlyUsage(timezone)).costMicroUsd / 1e6
  if (spent < config.monthlyLimitUsd) return null
  return `This month's assistant budget ($${config.monthlyLimitUsd}) is used up. Raise ASSISTANT_MONTHLY_LIMIT_USD to continue.`
}
