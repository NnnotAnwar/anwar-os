import "server-only"
import { z } from "zod"
import { monthlyVoiceUsage, recordVoiceUsage } from "@/core/ai-usage"
import type { Viewer } from "@/core/auth"
import { db } from "@/db"
import { transcriber, VOICE_MAX_SECONDS, VoiceApiError, voiceConfig } from "@/lib/elevenlabs"
import { consumeRateLimit } from "@/lib/rate-limit"
import { OsbotApiError, osbotUploadRoute, parseInput } from "./api"

// Voice messages from osbot: the bot downloads the recording from Telegram and
// sends it here; ElevenLabs Speech-to-Text (src/lib/elevenlabs.ts) turns it into
// text, which the bot then handles like a typed message. The audio is passed
// through and dropped, never stored. Each transcription is logged (seconds,
// estimated cost) next to the assistant's usage, for Settings and the monthly cap.

const MAX_AUDIO_BYTES = 4 * 1024 * 1024
const RATE = { window: 10 * 60, max: 20 }

export const voiceInput = z.object({
  /** The recording, base64 (Telegram voice: OGG/Opus). */
  audio: z.string().min(4).max(Math.ceil((MAX_AUDIO_BYTES * 4) / 3) + 4),
  mime: z
    .string()
    .regex(/^audio\/[a-z0-9.+-]{1,40}$/i)
    .default("audio/ogg"),
  /** Length as Telegram reports it, in seconds. */
  duration: z.number().int().min(0).max(24 * 3600),
})

export type VoiceReply = { text: string; language: string | null; seconds: number }

export async function transcribeVoice(owner: Pick<Viewer, "id" | "timezone">, input: z.infer<typeof voiceInput>): Promise<VoiceReply> {
  const config = voiceConfig()
  if (!config.apiKey) throw new OsbotApiError(503, "voice_disabled", "Voice messages are off: add ELEVENLABS_API_KEY on the server.")
  if (input.duration > VOICE_MAX_SECONDS) {
    throw new OsbotApiError(413, "too_long", `Voice messages can be up to ${VOICE_MAX_SECONDS / 60} minutes.`)
  }
  const audio = Buffer.from(input.audio, "base64")
  if (audio.byteLength === 0 || audio.byteLength > MAX_AUDIO_BYTES) throw new OsbotApiError(413, "too_large", "That recording is too large.")

  if (config.monthlyLimitMinutes !== null) {
    const used = await monthlyVoiceUsage(owner.timezone)
    if (used.seconds >= config.monthlyLimitMinutes * 60) {
      throw new OsbotApiError(
        402,
        "monthly_limit",
        `This month's ${config.monthlyLimitMinutes} minutes of voice are used up. Raise VOICE_MONTHLY_LIMIT_MINUTES to continue.`,
      )
    }
  }
  const rate = await consumeRateLimit(db, `voice:${owner.id}`, RATE)
  if (!rate.allowed) throw new OsbotApiError(429, "rate_limited", "That's a lot of voice messages. Try again in a few minutes.")

  let result
  try {
    result = await transcriber()({ audio, mime: input.mime, model: config.model, apiKey: config.apiKey })
  } catch (error) {
    if (error instanceof VoiceApiError) throw new OsbotApiError(502, "voice_failed", error.message)
    throw error
  }
  const seconds = Math.ceil(result.seconds ?? input.duration)
  await recordVoiceUsage({ model: config.model, seconds })
  return { text: result.text.trim(), language: result.language, seconds }
}

/** POST voice { audio, mime?, duration } → { text, language, seconds }. */
export const voicePOST = osbotUploadRoute(async ({ body, owner }) => transcribeVoice(owner, parseInput(voiceInput, body)))
