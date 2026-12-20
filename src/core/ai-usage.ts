import "server-only"
import { and, eq, gte, ne, sql } from "drizzle-orm"
import { asViewer } from "@/core/auth"
import { assistantUsage, type AssistantUsageKind } from "@/db/schema"
import { costMicroUsd, tokenCounts } from "@/lib/claude-pricing"
import { voiceCostMicroUsd } from "@/lib/elevenlabs"

// The usage log: one row per Claude API response (chat turns, receipt photos,
// inbox sorting, the day plan, spoken amounts read for the expense bot: kind
// "entry") and one per voice message transcribed by ElevenLabs for osbot or the
// expense bot (kind "voice", audio_seconds), written as the viewer (RLS: own rows). Feeds the
// monthly lines in Settings, the optional ASSISTANT_MONTHLY_LIMIT_USD stop
// (Claude rows only) and the VOICE_MONTHLY_LIMIT_MINUTES stop (voice rows).

type SdkUsage = Parameters<typeof tokenCounts>[0]

export async function recordUsage(entry: { kind: AssistantUsageKind; model: string; usage: SdkUsage; conversationId?: string | null }) {
  const counts = tokenCounts(entry.usage)
  try {
    await asViewer((tx) =>
      tx.insert(assistantUsage).values({
        kind: entry.kind,
        model: entry.model,
        conversationId: entry.conversationId ?? null,
        ...counts,
        costMicroUsd: costMicroUsd(entry.model, counts),
      }),
    )
  } catch (error) {
    // Never fail a user's request over bookkeeping.
    console.error("ai usage: could not record", error)
  }
}

/** One transcribed voice message; never fails the request. */
export async function recordVoiceUsage(entry: { model: string; seconds: number }) {
  const seconds = Math.max(0, Math.ceil(entry.seconds))
  try {
    await asViewer((tx) =>
      tx.insert(assistantUsage).values({ kind: "voice", model: entry.model, audioSeconds: seconds, costMicroUsd: voiceCostMicroUsd(seconds) }),
    )
  } catch (error) {
    console.error("ai usage: could not record voice", error)
  }
}

const sinceMonthStart = (timezone: string) =>
  gte(assistantUsage.createdAt, sql`(date_trunc('month', now() at time zone ${timezone}) at time zone ${timezone})`)

export type MonthlyUsage = {
  requests: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costMicroUsd: number
}

/** The viewer's Claude usage (voice rows left out) since the first of this month (UTC midnight of the month's first day in `timezone`). */
export async function monthlyUsage(timezone: string): Promise<MonthlyUsage> {
  const [row] = await asViewer((tx) =>
    tx
      .select({
        requests: sql<number>`count(*)::int`,
        inputTokens: sql<number>`coalesce(sum(${assistantUsage.inputTokens}), 0)::bigint`,
        outputTokens: sql<number>`coalesce(sum(${assistantUsage.outputTokens}), 0)::bigint`,
        cacheReadTokens: sql<number>`coalesce(sum(${assistantUsage.cacheReadTokens}), 0)::bigint`,
        cacheWriteTokens: sql<number>`coalesce(sum(${assistantUsage.cacheWriteTokens}), 0)::bigint`,
        costMicroUsd: sql<number>`coalesce(sum(${assistantUsage.costMicroUsd}), 0)::bigint`,
      })
      .from(assistantUsage)
      .where(
        and(eq(assistantUsage.ownerId, sql`app.current_user_id()`), ne(assistantUsage.kind, "voice"), sinceMonthStart(timezone)),
      ),
  )
  return {
    requests: Number(row?.requests ?? 0),
    inputTokens: Number(row?.inputTokens ?? 0),
    outputTokens: Number(row?.outputTokens ?? 0),
    cacheReadTokens: Number(row?.cacheReadTokens ?? 0),
    cacheWriteTokens: Number(row?.cacheWriteTokens ?? 0),
    costMicroUsd: Number(row?.costMicroUsd ?? 0),
  }
}

export type MonthlyVoiceUsage = { messages: number; seconds: number; costMicroUsd: number }

/** The viewer's voice messages since the first of this month (in `timezone`). */
export async function monthlyVoiceUsage(timezone: string): Promise<MonthlyVoiceUsage> {
  const [row] = await asViewer((tx) =>
    tx
      .select({
        messages: sql<number>`count(*)::int`,
        seconds: sql<number>`coalesce(sum(${assistantUsage.audioSeconds}), 0)::bigint`,
        costMicroUsd: sql<number>`coalesce(sum(${assistantUsage.costMicroUsd}), 0)::bigint`,
      })
      .from(assistantUsage)
      .where(and(eq(assistantUsage.ownerId, sql`app.current_user_id()`), eq(assistantUsage.kind, "voice"), sinceMonthStart(timezone))),
  )
  return { messages: Number(row?.messages ?? 0), seconds: Number(row?.seconds ?? 0), costMicroUsd: Number(row?.costMicroUsd ?? 0) }
}
