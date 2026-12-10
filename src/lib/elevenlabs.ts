import "server-only"

// ElevenLabs Speech-to-Text (Scribe): osbot's voice messages become text here.
// The key lives on web only; the bot sends the audio to the signed internal API
// (POST /api/internal/osbot/voice) and never sees it. Audio is sent to
// ElevenLabs and dropped: nothing is stored on our side.
//
// Environment (web only; infra/.env.example):
//   ELEVENLABS_API_KEY        required for voice; unset = osbot says voice is off
//   VOICE_MODEL               Scribe model, default scribe_v3 (same price as v2)
//   VOICE_MONTHLY_LIMIT_MINUTES  stop transcribing once this month's audio reaches
//                             it; default 120, 0 = no cap
//
// Plain fetch + FormData (POST /v1/speech-to-text, header xi-api-key); the
// official SDK would add a dependency for one call. No language_code: Scribe
// detects it (Anwar speaks Russian, Czech and English).

export const VOICE_MAX_SECONDS = 5 * 60
/** List price, batch Scribe v2/v3: $0.20 per hour of audio, billed per second. */
export const VOICE_USD_PER_HOUR = 0.2
const DEFAULT_MONTHLY_MINUTES = 120
const ENDPOINT = "https://api.elevenlabs.io/v1/speech-to-text"
const TIMEOUT_MS = 90_000

export type VoiceConfig = {
  apiKey: string | null
  model: string
  /** null = no cap. */
  monthlyLimitMinutes: number | null
}

const MODEL_ID = /^[a-z0-9][a-z0-9_.-]{2,40}$/

export function voiceConfig(env: Record<string, string | undefined> = process.env): VoiceConfig {
  const model = env.VOICE_MODEL?.trim()
  const raw = env.VOICE_MONTHLY_LIMIT_MINUTES?.trim()
  const limit = raw ? Number(raw) : DEFAULT_MONTHLY_MINUTES
  return {
    apiKey: env.ELEVENLABS_API_KEY?.trim() || null,
    model: model && MODEL_ID.test(model) ? model : "scribe_v3",
    monthlyLimitMinutes: Number.isFinite(limit) && limit > 0 ? limit : Number.isFinite(limit) && limit === 0 ? null : DEFAULT_MONTHLY_MINUTES,
  }
}

export function isVoiceEnabled(): boolean {
  return voiceConfig().apiKey !== null
}

/** Estimated cost of `seconds` of audio, in millionths of a US dollar. */
export function voiceCostMicroUsd(seconds: number): number {
  return Math.round((Math.max(0, seconds) * VOICE_USD_PER_HOUR * 1e6) / 3600)
}

export type Transcript = {
  text: string
  /** As ElevenLabs reports it ("rus", "ces", "eng" or two-letter), or null. */
  language: string | null
  /** Billed length; ElevenLabs' audio_duration_secs when it gives one. */
  seconds: number | null
}

export type Transcriber = (input: { audio: Uint8Array; mime: string; model: string; apiKey: string }) => Promise<Transcript>

/** A failure from ElevenLabs, with a sentence the owner can act on. */
export class VoiceApiError extends Error {
  constructor(
    readonly status: number | null,
    message: string,
  ) {
    super(message)
  }
}

function describeStatus(status: number): string {
  if (status === 401 || status === 403) return "ElevenLabs refused the key. Check ELEVENLABS_API_KEY on the server."
  if (status === 402) return "The ElevenLabs account is out of credits."
  if (status === 429) return "ElevenLabs is busy right now. Try again in a minute."
  if (status === 400 || status === 422) return "ElevenLabs couldn't read that recording."
  return `ElevenLabs answered ${status}. Try again in a bit.`
}

const elevenLabs: Transcriber = async ({ audio, mime, model, apiKey }) => {
  const form = new FormData()
  form.append("model_id", model)
  form.append("tag_audio_events", "false")
  form.append("file", new Blob([audio], { type: mime }), mime.includes("ogg") ? "voice.ogg" : "voice")
  let response: Response
  try {
    // enable_logging stays default: zero retention is for enterprise plans only.
    response = await fetch(ENDPOINT, { method: "POST", headers: { "xi-api-key": apiKey }, body: form, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw new VoiceApiError(null, error instanceof Error && error.name === "TimeoutError" ? "ElevenLabs took too long. Try again." : "Couldn't reach ElevenLabs. Try again in a bit.")
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => "")
    console.warn(`voice: ElevenLabs answered ${response.status}`, detail.slice(0, 300))
    throw new VoiceApiError(response.status, describeStatus(response.status))
  }
  const data = (await response.json()) as { text?: unknown; language_code?: unknown; audio_duration_secs?: unknown }
  return {
    text: typeof data.text === "string" ? data.text : "",
    language: typeof data.language_code === "string" ? data.language_code : null,
    seconds: typeof data.audio_duration_secs === "number" && Number.isFinite(data.audio_duration_secs) ? data.audio_duration_secs : null,
  }
}

let override: Transcriber | null = null

/** The transcriber in use (ElevenLabs, or a stand-in in tests). */
export function transcriber(): Transcriber {
  return override ?? elevenLabs
}

/** Tests only: answer with a scripted stand-in instead of the real API. */
export function setTranscriberForTests(fn: Transcriber | null) {
  override = fn
}
