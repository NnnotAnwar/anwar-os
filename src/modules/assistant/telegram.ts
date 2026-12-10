import "server-only"
import { z } from "zod"
import type { Viewer } from "@/core/auth"
import { modulesFor } from "@/core/module"
import { claudeClient, claudeConfig, describeClaudeError } from "@/lib/claude"
import { modules } from "@/modules/_registry"
import { runTurn, type EngineStore, type TurnOutcome, type TurnStart } from "./engine"
import { textOf, titleFrom } from "./lib/history"
import { contextLine, SYSTEM_PROMPT } from "./lib/prompt"
import { MAX_MESSAGE_CHARS, type ConfirmCard, type ToolChip } from "./lib/protocol"
import { DISABLED_MESSAGE, overMonthlyLimit, rateLimited } from "./limits"
import { conversationStore, createConversation, getTelegramConversation } from "./store"
import { loadTools } from "./tools"

// One assistant turn for osbot (POST /api/internal/osbot/assistant, wired in
// src/modules/osbot/assistant-routes.ts). The same engine, tools, store, rate
// limit and monthly budget as the web chat; the differences are only in how
// the turn is carried:
//   - one ongoing conversation per owner (assistant_conversations.telegram),
//     until the bot's /new; it also shows in the web chat list;
//   - no stream: the bot gets the finished reply in one JSON answer;
//   - confirm cards become the bot's Confirm / Cancel buttons, and one tap
//     decides every card of that step at once.
// Runs inside the internal API's actAs(owner), so every tool goes through RLS.

export const telegramInput = z.union([
  z.object({ text: z.string().trim().min(1, "Type a question.").max(MAX_MESSAGE_CHARS, "That message is too long.") }).strict(),
  z.object({ decision: z.enum(["approve", "reject"]), card: z.string().min(1).max(100) }).strict(),
])
export type TelegramInput = z.infer<typeof telegramInput>

/** A turn the bot should not run, with the sentence to show (the API turns it into a 4xx/5xx). */
export class AssistantRefusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

export type TelegramReply = {
  status: TurnOutcome
  conversationId: string
  /** The conversation in the web chat. */
  url: string
  /** Claude's words this turn (light Markdown), steps separated by a blank line. */
  text: string
  /** Changes waiting for Confirm / Cancel (empty unless status is awaiting_confirmation). */
  cards: ConfirmCard[]
  /** What became of the cards just decided: approved, declined or error. */
  results: Pick<ToolChip, "id" | "label" | "summary" | "status">[]
  notices: { tone: "info" | "error"; text: string }[]
}

/** Upper bound for one turn; the bot waits a little longer than this. */
export const TELEGRAM_TURN_TIMEOUT_MS = 150_000

const STALE = "That question was already answered or replaced by a newer message."

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

export async function telegramTurn(owner: Viewer, input: TelegramInput, options: { timeoutMs?: number } = {}): Promise<TelegramReply> {
  if (!modulesFor(modules, owner.role).some((mod) => mod.id === "assistant")) {
    throw new AssistantRefusal(403, "forbidden", "The assistant isn't available to you.")
  }
  const config = claudeConfig()
  if (!config.apiKey) throw new AssistantRefusal(503, "ai_disabled", DISABLED_MESSAGE)
  const limited = await rateLimited(owner)
  if (limited) throw new AssistantRefusal(429, "rate_limited", limited)
  const overBudget = await overMonthlyLimit(config, owner.timezone)
  if (overBudget) throw new AssistantRefusal(402, "monthly_limit", overBudget)

  let loaded = await getTelegramConversation()
  let start: TurnStart
  let decided = new Set<string>()
  if ("decision" in input) {
    const pending = loaded?.conversation.pending
    if (!loaded || !pending || !pending.calls.some((call) => call.id === input.card)) throw new AssistantRefusal(409, "stale", STALE)
    decided = new Set(pending.calls.map((call) => call.id))
    start = { kind: "decisions", decisions: Object.fromEntries(pending.calls.map((call) => [call.id, input.decision])) }
  } else {
    start = {
      kind: "message",
      blocks: [
        { type: "text", text: contextLine(new Date(), owner.timezone) },
        { type: "text", text: input.text },
      ],
      text: input.text,
      hasImage: false,
    }
    if (!loaded) {
      try {
        loaded = { conversation: await createConversation(titleFrom(input.text, false), config.chatModel, { telegram: true }), messages: [] }
      } catch (error) {
        // Two first messages at once: the other one created it (one Telegram conversation per owner).
        loaded = await getTelegramConversation()
        if (!loaded) throw error
      }
    }
  }
  const { conversation, messages } = loaded

  const said: string[] = []
  const results: TelegramReply["results"] = []
  const notices: TelegramReply["notices"] = []
  let cards: ConfirmCard[] = []
  const saved = conversationStore(conversation.id)
  // Claude's words come from what the turn stored, so a retried step's half-streamed text never doubles up.
  const store: EngineStore = {
    ...saved,
    async append(kind, content, meta) {
      const message = await saved.append(kind, content, meta)
      if (kind === "assistant") {
        const text = textOf(content).trim()
        if (text) said.push(text)
      }
      return message
    },
  }

  let status: TurnOutcome
  try {
    status = await runTurn({
      client: claudeClient(),
      model: conversation.model,
      system: SYSTEM_PROMPT,
      effort: config.chatEffort,
      maxTokens: config.maxTokens,
      history: messages,
      pending: conversation.pending,
      start,
      tools: await loadTools(owner.role),
      store,
      emit(event) {
        if (event.type === "confirm") cards = event.cards
        else if (event.type === "tool" && decided.has(event.chip.id)) {
          const { id, label, summary, status } = event.chip
          results.push({ id, label, summary, status })
        } else if (event.type === "notice" && event.text !== "Retrying…") notices.push({ tone: event.tone, text: event.text })
      },
      signal: AbortSignal.timeout(options.timeoutMs ?? TELEGRAM_TURN_TIMEOUT_MS),
    })
  } catch (error) {
    console.error("assistant: telegram turn failed", error)
    notices.push({ tone: "error", text: describeClaudeError(error) })
    status = "stopped"
  }
  if (status === "aborted") notices.push({ tone: "error", text: "That took too long, so I stopped. Ask again, perhaps for less at once." })

  return {
    status,
    conversationId: conversation.id,
    url: `${baseUrl()}/app/assistant/${conversation.id}`,
    text: said.join("\n\n"),
    cards: status === "awaiting_confirmation" ? cards : [],
    results,
    notices,
  }
}
