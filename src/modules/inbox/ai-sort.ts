import "server-only"
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod"
import { recordUsage } from "@/core/ai-usage"
import { requireViewer } from "@/core/auth"
import { modulesFor } from "@/core/module"
import { runModuleAction } from "@/core/module-actions"
import { claudeClient, claudeConfig } from "@/lib/claude"
import { modules } from "@/modules/_registry"
import { FALLBACK_BETA } from "@/modules/assistant/engine"
import { DISABLED_MESSAGE, overMonthlyLimit, rateLimited } from "@/modules/assistant/limits"
import { actions } from "./actions"
import {
  buildSortRequest,
  checkSuggestions,
  MAX_SORT_ITEMS,
  parseSortAnswer,
  sortOutput,
  type SortList,
  type SortProject,
  type SortProposal,
} from "./lib/ai-sort"

// "Sort with AI": one Claude call suggests a destination and a title for each
// of the oldest unprocessed inbox items. It files nothing: the owner reviews
// the suggestions and applies the ones they pick through the normal `process`
// action (server-actions.ts). Same doors as the assistant: off without
// ANTHROPIC_API_KEY, its message rate limit and monthly budget, usage logged
// as kind "inbox".

/**
 * Cap on one answer (thinking included). 30 suggestions are about 1,500
 * tokens; this bounds the worst case at ~$0.06 of output on Sonnet 5.5.
 */
const MAX_OUTPUT_TOKENS = 6000

export type SortRefusalCode = "forbidden" | "ai_disabled" | "rate_limited" | "monthly_limit" | "empty" | "failed"

/** A sort that didn't run or didn't work, with the sentence to show. */
export class InboxSortError extends Error {
  constructor(
    readonly code: SortRefusalCode,
    message: string,
  ) {
    super(message)
  }
}

export async function proposeInboxSort(now = new Date()): Promise<SortProposal> {
  const viewer = await requireViewer()
  if (!modulesFor(modules, viewer.role).some((mod) => mod.id === "assistant")) {
    throw new InboxSortError("forbidden", "Sorting with AI isn't available to you.")
  }
  const config = claudeConfig()
  if (!config.apiKey) throw new InboxSortError("ai_disabled", DISABLED_MESSAGE)

  const [items, total] = await Promise.all([
    actions.list.handler({ processed: false, limit: MAX_SORT_ITEMS }),
    actions.count.handler({}),
  ])
  if (items.length === 0) throw new InboxSortError("empty", "Nothing to sort: the inbox is empty.")

  const limited = await rateLimited(viewer)
  if (limited) throw new InboxSortError("rate_limited", limited)
  const overBudget = await overMonthlyLimit(config, viewer.timezone)
  if (overBudget) throw new InboxSortError("monthly_limit", overBudget)

  const [lists, projects] = await Promise.all([
    runModuleAction<SortList[]>("tasks", "lists", {}).catch((): SortList[] => []),
    runModuleAction<SortProject[]>("tasks", "projects", {}).catch((): SortProject[] => []),
  ])
  const request = buildSortRequest({ now, timezone: viewer.timezone, items, lists, projects })

  const response = await claudeClient().beta.messages.create({
    model: config.chatModel,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: request.system,
    messages: [{ role: "user", content: request.user }],
    output_config: { effort: config.chatEffort, format: zodOutputFormat(sortOutput) },
    betas: [FALLBACK_BETA],
    fallbacks: "default",
  })
  await recordUsage({ kind: "inbox", model: response.model || config.chatModel, usage: response.usage })

  if (response.stop_reason === "refusal") throw new InboxSortError("failed", "Claude declined to sort these items. Sort them by hand this time.")
  const text = response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("")
  const answer = response.stop_reason === "max_tokens" ? null : parseSortAnswer(text)
  if (!answer) throw new InboxSortError("failed", "Claude's answer came back incomplete. Try again.")

  return {
    itemIds: items.map((item) => item.id),
    suggestions: checkSuggestions(answer, request.refs),
    lists: lists.map(({ id, name }) => ({ id, name })),
    projects: projects.map(({ id, title }) => ({ id, title })),
    remaining: Math.max(0, total - items.length),
  }
}
