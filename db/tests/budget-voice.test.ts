// Voice messages to the expense bot through its API: POST
// /api/internal/budget-bot/voice (the shared ElevenLabs transcription,
// src/core/voice.ts) and POST /api/internal/budget-bot/voice/entry (spoken
// amounts → the bot's entry syntax, src/modules/budget/voice). Signed like the
// rest of the bot's API, run as the site owner, with stand-ins for ElevenLabs
// and Claude (no network, no keys). Usage rows are made with a model name of
// this run only and removed afterwards. `pnpm test:db`.
import { randomBytes } from "node:crypto"
import postgres from "postgres"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { signedHeaders } from "@/lib/signed-request"
import { BUDGET_BOT_SIGNATURE_HEADERS } from "@/modules/budget/bot-api/lib"

const connection = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection,
}))

const SECRET = `budget-voice-test-${randomBytes(24).toString("hex")}`
process.env.BOT_EXPENSES_API_SECRET = SECRET

const { voicePOST, voiceEntryPOST } = await import("@/modules/budget/voice/bot-route")
const { setTranscriberForTests, VoiceApiError } = await import("@/lib/elevenlabs")
const { setClaudeClientForTests } = await import("@/lib/claude")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const run = randomBytes(4).toString("hex")
const VOICE_MODEL = `scribe_test_${run}`
const CLAUDE_MODEL = `claude-test-${run}`
const FAKE_KEY = ["test", "key", "not", "real"].join("-")
let owner = ""
let createdOwner = false
let voiceKeyExisted = true

const AUDIO = Buffer.from("OggS fake opus frames").toString("base64")

function post(handler: (request: Request) => Promise<Response>, path: string, body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body)
  return handler(
    new Request(`http://127.0.0.1:3303${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedHeaders(secret, { method: "POST", path, body: raw }, BUDGET_BOT_SIGNATURE_HEADERS) },
      body: raw,
    }),
  )
}

async function call(handler: (request: Request) => Promise<Response>, path: string, body: unknown) {
  const response = await post(handler, path, body)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, json: (await response.json()) as Record<string, any> }
}

const voice = (body: unknown) => call(voicePOST, "/api/internal/budget-bot/voice", body)
const entry = (body: unknown) => call(voiceEntryPOST, "/api/internal/budget-bot/voice/entry", body)

function claudeReads(output: Record<string, unknown> | null | Error) {
  const parse = vi.fn(async () => {
    if (output instanceof Error) throw output
    return { model: CLAUDE_MODEL, stop_reason: "end_turn", parsed_output: output, usage: { input_tokens: 400, output_tokens: 40 } }
  })
  setClaudeClientForTests({ messages: { parse } })
  return parse
}

beforeAll(async () => {
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-voice-owner-${run}`
    createdOwner = true
    await admin`insert into auth."user" (id, name, email, email_verified, role) values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  const [existing] = await admin`select 1 from auth.rate_limit where key = ${`voice:${owner}`}`
  voiceKeyExisted = Boolean(existing)
  process.env.VOICE_MODEL = VOICE_MODEL
  process.env.VOICE_MONTHLY_LIMIT_MINUTES = "0" // the dev owner's own voice minutes never stop these tests
})

afterAll(async () => {
  setTranscriberForTests(null)
  setClaudeClientForTests(null)
  delete process.env.ELEVENLABS_API_KEY
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.VOICE_MODEL
  delete process.env.VOICE_MONTHLY_LIMIT_MINUTES
  await admin`delete from assistant_usage where owner_id = ${owner} and model in (${VOICE_MODEL}, ${CLAUDE_MODEL})`
  await admin`delete from auth.rate_limit where key = ${`ai-voice-entry:${owner}`}`
  if (!voiceKeyExisted) await admin`delete from auth.rate_limit where key = ${`voice:${owner}`}`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await admin.end()
})

describe("POST /api/internal/budget-bot/voice", () => {
  it("is signed like the rest of the bot's API", async () => {
    const response = await post(voicePOST, "/api/internal/budget-bot/voice", { audio: AUDIO, duration: 3 }, "wrong-secret-wrong-secret-wrong-secret")
    expect(response.status).toBe(401)
  })

  it("says voice is off without ELEVENLABS_API_KEY, calling nothing", async () => {
    delete process.env.ELEVENLABS_API_KEY
    const stand = vi.fn()
    setTranscriberForTests(stand)
    expect(await voice({ audio: AUDIO, duration: 3 })).toEqual({
      status: 503,
      json: { error: "voice_disabled", message: "Voice messages are off: add ELEVENLABS_API_KEY on the server." },
    })
    expect(stand).not.toHaveBeenCalled()
  })

  it("transcribes a recording far over the usual body limit and logs only its seconds", async () => {
    process.env.ELEVENLABS_API_KEY = FAKE_KEY
    const stand = vi.fn(async () => ({ text: " Двести пятьдесят кофе. ", language: "rus", seconds: 2.4 }))
    setTranscriberForTests(stand)
    const big = randomBytes(1024 * 1024).toString("base64") // a ~1 MB voice message
    expect(await voice({ audio: big, mime: "audio/ogg", duration: 3 })).toEqual({
      status: 200,
      json: { text: "Двести пятьдесят кофе.", language: "rus", seconds: 3 },
    })
    expect(stand).toHaveBeenCalledWith(expect.objectContaining({ mime: "audio/ogg", model: VOICE_MODEL, apiKey: FAKE_KEY }))
    const rows = await admin`select kind, audio_seconds, input_tokens from assistant_usage where owner_id = ${owner} and model = ${VOICE_MODEL}`
    expect(rows).toEqual([{ kind: "voice", audio_seconds: 3, input_tokens: 0 }])
  })

  it("refuses over 5 minutes before ElevenLabs, and passes its failures on", async () => {
    process.env.ELEVENLABS_API_KEY = FAKE_KEY
    const stand = vi.fn()
    setTranscriberForTests(stand)
    expect(await voice({ audio: AUDIO, duration: 301 })).toMatchObject({ status: 413, json: { error: "too_long" } })
    expect(stand).not.toHaveBeenCalled()
    setTranscriberForTests(async () => {
      throw new VoiceApiError(402, "The ElevenLabs account is out of credits.")
    })
    expect(await voice({ audio: AUDIO, duration: 3 })).toEqual({
      status: 502,
      json: { error: "voice_failed", message: "The ElevenLabs account is out of credits." },
    })
    expect(await voice({ duration: 3 })).toMatchObject({ status: 400, json: { error: "invalid_input" } })
  })
})

describe("POST /api/internal/budget-bot/voice/entry", () => {
  it("says reading spoken amounts is off without ANTHROPIC_API_KEY", async () => {
    delete process.env.ANTHROPIC_API_KEY
    const parse = claudeReads(null)
    expect(await entry({ text: "двести пятьдесят кофе" })).toMatchObject({ status: 503, json: { error: "ai_disabled" } })
    expect(parse).not.toHaveBeenCalled()
  })

  it("turns spoken numbers into the bot's entry syntax, saving nothing", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY
    const [{ n: before }] = await admin`select count(*)::int as n from budget_transactions where owner_id = ${owner}`
    claudeReads({ is_entry: true, income: true, amount: 25000, currency: null, note: "зарплата", yesterday: false })
    expect(await entry({ text: "Плюс двадцать пять тысяч зарплата" })).toEqual({ status: 200, json: { entry: "+25000 зарплата" } })
    claudeReads({ is_entry: true, income: false, amount: 100, currency: "EUR", note: "обед", yesterday: false })
    expect(await entry({ text: "Сто евро обед" })).toEqual({ status: 200, json: { entry: "100 eur обед" } })
    const [{ n: after }] = await admin`select count(*)::int as n from budget_transactions where owner_id = ${owner}`
    expect(after).toBe(before)
  })

  it("answers null for what isn't an entry, and for a long transcript without a call", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY
    claudeReads({ is_entry: false, income: false, amount: null, currency: null, note: null, yesterday: false })
    expect(await entry({ text: "Напомни позвонить маме" })).toEqual({ status: 200, json: { entry: null } })
    const parse = claudeReads(null)
    expect(await entry({ text: "слово ".repeat(120) })).toEqual({ status: 200, json: { entry: null } })
    expect(parse).not.toHaveBeenCalled()
    expect(await entry({ text: "" })).toMatchObject({ status: 400, json: { error: "invalid_input" } })
  })

  it("a Claude failure is a short 502", async () => {
    process.env.ANTHROPIC_API_KEY = FAKE_KEY
    claudeReads(new Error("socket hang up"))
    expect(await entry({ text: "сто кофе" })).toMatchObject({ status: 502, json: { error: "ai_failed", message: expect.any(String) } })
  })
})
