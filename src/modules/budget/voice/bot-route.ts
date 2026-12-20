import "server-only"
import { z } from "zod"
import { internalApi, InternalApiError, parseInput } from "@/core/internal-api"
import { MAX_VOICE_BODY_BYTES, transcribeVoice, voiceInput } from "@/core/voice"
import { db } from "@/db"
import { claudeClient, claudeConfig, describeClaudeError } from "@/lib/claude"
import { consumeRateLimit } from "@/lib/rate-limit"
import { budgetBotRoute } from "../bot-api/api"
import { BUDGET_BOT_SIGNATURE_HEADERS } from "../bot-api/lib"
import { MAX_ENTRY_TRANSCRIPT } from "./lib"
import { normalizeEntry } from "./normalize"

// Voice messages to the expense bot, two signed calls (same secret, headers and
// owner as the rest of its API, bot-api/api.ts):
//
// POST /api/internal/budget-bot/voice { audio, mime?, duration } → { text, language, seconds }
//   The shared transcription (src/core/voice.ts): ElevenLabs, 5 minutes at most,
//   the monthly voice cap and rate limit osbot also uses, seconds logged as
//   usage (kind "voice"). Errors: 503 voice_disabled (no ELEVENLABS_API_KEY),
//   413 too_long / too_large, 402 monthly_limit, 429 rate_limited, 502 voice_failed.
//
// POST /api/internal/budget-bot/voice/entry { text } → { entry: "250 кофе" | null }
//   Only when the bot's own parser can't read the transcript: Claude (the
//   receipt model) rewrites spoken numbers into the bot's entry syntax, or says
//   it isn't an entry. Saves nothing. Errors: 503 ai_disabled (no
//   ANTHROPIC_API_KEY), 429 rate_limited, 502 ai_failed (details logged).
//
// Neither the recording nor the transcript is stored or logged.

const budgetBotVoiceRoute = internalApi({
  name: "budget-bot api",
  secretEnv: "BOT_EXPENSES_API_SECRET",
  headers: BUDGET_BOT_SIGNATURE_HEADERS,
  maxBodyBytes: MAX_VOICE_BODY_BYTES,
})

/** Voice entries per owner per hour (each is one Claude call). */
const ENTRY_RATE = { window: 60 * 60, max: 60 }

export const voiceEntryInput = z.object({ text: z.string().trim().min(1).max(MAX_ENTRY_TRANSCRIPT * 8) })

export const voicePOST = budgetBotVoiceRoute(async ({ body, owner }) => transcribeVoice(owner, parseInput(voiceInput, body)))

export const voiceEntryPOST = budgetBotRoute(async ({ body, owner }) => {
  const { text } = parseInput(voiceEntryInput, body)
  if (text.length > MAX_ENTRY_TRANSCRIPT) return { entry: null }
  const config = claudeConfig()
  if (!config.apiKey) throw new InternalApiError(503, "ai_disabled", "Reading spoken amounts is off: add ANTHROPIC_API_KEY on the server.")
  const limit = await consumeRateLimit(db, `ai-voice-entry:${owner.id}`, ENTRY_RATE)
  if (!limit.allowed) throw new InternalApiError(429, "rate_limited", "That's a lot of voice entries for one hour. Type the amount instead.")
  try {
    return { entry: await normalizeEntry(claudeClient(), config.receiptModel, text) }
  } catch (error) {
    // The error only: never the transcript.
    console.error("budget-bot api: voice entry failed", error instanceof Error ? error.name : "error")
    throw new InternalApiError(502, "ai_failed", describeClaudeError(error))
  }
})
