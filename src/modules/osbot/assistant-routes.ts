import "server-only"
import { endTelegramConversation } from "@/modules/assistant/store"
import { AssistantRefusal, telegramInput, telegramTurn } from "@/modules/assistant/telegram"
import { OsbotApiError, osbotRoute, parseInput } from "./api"

// The AI assistant from Telegram (osbot's /ask). The turn itself lives with the
// assistant (src/modules/assistant/telegram.ts); these only carry it.

/**
 * POST assistant { text } | { decision: "approve" | "reject", card }: one turn of
 * the owner's Telegram conversation → { status, text, cards, results, notices, url }.
 * Refusals: 503 ai_disabled, 402 monthly_limit, 429 rate_limited, 409 stale (an old card).
 */
export const assistantPOST = osbotRoute(async ({ body, owner }) => {
  const input = parseInput(telegramInput, body)
  try {
    return await telegramTurn(owner, input)
  } catch (error) {
    if (error instanceof AssistantRefusal) throw new OsbotApiError(error.status, error.code, error.message)
    throw error
  }
})

/** POST assistant/new: the next message starts a new conversation → { ended: id | null }. */
export const assistantNewPOST = osbotRoute(async () => ({ ended: await endTelegramConversation() }))
