// Voice messages from osbot: transcribeVoice (src/modules/osbot/voice-routes.ts)
// against Postgres with a stand-in for ElevenLabs (no network, no key), and the
// signed route that carries it (POST /api/internal/osbot/voice). Transcriptions
// run as a test user, so the real owner's usage is never touched. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/modules/osbot/signature"

const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))

const SECRET = `osbot-test-${randomBytes(24).toString("hex")}`
process.env.OSBOT_API_SECRET = SECRET
process.env.BETTER_AUTH_URL ??= "http://127.0.0.1:3303"

const { actAs } = await import("@/core/auth")
const { monthlyUsage, monthlyVoiceUsage } = await import("@/core/ai-usage")
const { setTranscriberForTests, VoiceApiError } = await import("@/lib/elevenlabs")
const { OsbotApiError } = await import("@/modules/osbot/api")
const { transcribeVoice, voicePOST } = await import("@/modules/osbot/voice-routes")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-voice-${run}`
// The osbot route acts as the site owner; on a fresh database (CI) there is
// none, so the route tests get a stand-in owner, removed afterwards.
const standInOwner = `test-voice-owner-${run}`
let createdOwner = false
const aliceViewer = {
  id: alice,
  email: `${alice}@test.local`,
  role: "owner" as const,
  displayName: "Alice",
  isAnonymous: false,
  twoFactorEnabled: false,
  timezone: "Europe/Prague",
  locale: "en",
}

const AUDIO = Buffer.from("OggS fake opus frames")
const input = (over: Record<string, unknown> = {}) => ({ audio: AUDIO.toString("base64"), mime: "audio/ogg", duration: 7, ...over })
const transcribe = (over: Record<string, unknown> = {}) => actAs(aliceViewer, () => transcribeVoice(aliceViewer, input(over) as never))
const voiceRows = () =>
  admin<{ kind: string; model: string; audio_seconds: number; cost_micro_usd: string }[]>`
    select kind, model, audio_seconds, cost_micro_usd from assistant_usage where owner_id = ${alice} order by created_at`

async function refusal(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof OsbotApiError) return { status: error.status, code: error.code }
    throw error
  }
  return null
}

beforeAll(async () => {
  await admin`insert into auth."user" (id, name, email, email_verified) values (${alice}, 'Alice', ${`${alice}@test.local`}, true)`
  const [row] = await admin`select app.site_owner_id() as id`
  if (!row?.id) {
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${standInOwner}, 'Owner', ${`${standInOwner}@test.local`}, true, 'owner')`
  }
})

afterAll(async () => {
  setTranscriberForTests(null)
  delete process.env.ELEVENLABS_API_KEY
  delete process.env.VOICE_MONTHLY_LIMIT_MINUTES
  delete process.env.VOICE_MODEL
  await admin`delete from auth.rate_limit where key = ${`voice:${alice}`}`
  await admin`delete from auth."user" where id = ${alice}`
  if (createdOwner) await admin`delete from auth."user" where id = ${standInOwner}`
  await admin.end()
})

describe("transcribeVoice", () => {
  it("is off without ELEVENLABS_API_KEY and calls nothing", async () => {
    delete process.env.ELEVENLABS_API_KEY
    const stand = vi.fn()
    setTranscriberForTests(stand)
    expect(await refusal(transcribe())).toEqual({ status: 503, code: "voice_disabled" })
    expect(stand).not.toHaveBeenCalled()
  })

  it("transcribes, keeps no audio and logs the seconds as voice usage", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    process.env.VOICE_MODEL = "scribe_v3"
    const stand = vi.fn(async () => ({ text: "  Купить молоко завтра  ", language: "rus", seconds: 7.2 }))
    setTranscriberForTests(stand)

    expect(await transcribe()).toEqual({ text: "Купить молоко завтра", language: "rus", seconds: 8 })
    expect(stand).toHaveBeenCalledWith({ audio: AUDIO, mime: "audio/ogg", model: "scribe_v3", apiKey: "test-key-not-real" })
    expect(await voiceRows()).toEqual([{ kind: "voice", model: "scribe_v3", audio_seconds: 8, cost_micro_usd: "444" }])
  })

  it("falls back to Telegram's length when ElevenLabs gives none", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    setTranscriberForTests(async () => ({ text: "Ahoj", language: null, seconds: null }))
    expect(await transcribe({ duration: 12 })).toMatchObject({ text: "Ahoj", seconds: 12 })
  })

  it("counts voice apart from the assistant's Claude budget", async () => {
    const [voice, claude] = await actAs(aliceViewer, () => Promise.all([monthlyVoiceUsage("Europe/Prague"), monthlyUsage("Europe/Prague")]))
    expect(voice).toEqual({ messages: 2, seconds: 20, costMicroUsd: 444 + 667 })
    expect(claude).toMatchObject({ requests: 0, costMicroUsd: 0 })
  })

  it("refuses recordings over 5 minutes before calling ElevenLabs", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    const stand = vi.fn()
    setTranscriberForTests(stand)
    expect(await refusal(transcribe({ duration: 301 }))).toEqual({ status: 413, code: "too_long" })
    expect(await refusal(transcribe({ audio: "" }))).toEqual({ status: 413, code: "too_large" })
    expect(stand).not.toHaveBeenCalled()
  })

  it("passes an ElevenLabs failure on as voice_failed and logs nothing", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    setTranscriberForTests(async () => {
      throw new VoiceApiError(429, "ElevenLabs is busy right now. Try again in a minute.")
    })
    const before = (await voiceRows()).length
    expect(await refusal(transcribe())).toEqual({ status: 502, code: "voice_failed" })
    expect(await voiceRows()).toHaveLength(before)
  })

  it("stops at the monthly cap; 0 means no cap", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    const stand = vi.fn(async () => ({ text: "hi", language: "eng", seconds: 1 }))
    setTranscriberForTests(stand)
    process.env.VOICE_MONTHLY_LIMIT_MINUTES = "0.2" // 12 s; 20 s used above
    expect(await refusal(transcribe())).toEqual({ status: 402, code: "monthly_limit" })
    expect(stand).not.toHaveBeenCalled()
    process.env.VOICE_MONTHLY_LIMIT_MINUTES = "0"
    expect(await transcribe()).toMatchObject({ text: "hi" })
    delete process.env.VOICE_MONTHLY_LIMIT_MINUTES
  })
})

// ---------------------------------------------------------------------------

const PATH = "/api/internal/osbot/voice"

function signed(body: unknown) {
  const raw = JSON.stringify(body)
  return new Request(`http://127.0.0.1:3303${PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...signedHeaders(SECRET, { method: "POST", path: PATH, body: raw }) },
    body: raw,
  })
}

describe("POST /api/internal/osbot/voice", () => {
  // Only refusals here: they stop before any usage of the real owner is logged.
  it("refuses unsigned requests and bad input", async () => {
    const unsigned = await voicePOST(new Request(`http://127.0.0.1:3303${PATH}`, { method: "POST", body: "{}" }))
    expect(unsigned.status).toBe(401)
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    const bad = await voicePOST(signed({ audio: "AAAA", duration: -1 }))
    expect(bad.status).toBe(400)
  })

  it("takes a recording far over the usual 64 KB body limit, and says voice is off without a key", async () => {
    delete process.env.ELEVENLABS_API_KEY
    const big = randomBytes(1024 * 1024).toString("base64") // a ~1 MB voice message
    const response = await voicePOST(signed({ audio: big, mime: "audio/ogg", duration: 60 }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: "voice_disabled", message: expect.stringContaining("ELEVENLABS_API_KEY") })
  })

  it("refuses a recording over 5 minutes", async () => {
    process.env.ELEVENLABS_API_KEY = "test-key-not-real"
    const response = await voicePOST(signed({ audio: AUDIO.toString("base64"), duration: 600 }))
    expect(response.status).toBe(413)
    expect(await response.json()).toMatchObject({ error: "too_long" })
  })
})
