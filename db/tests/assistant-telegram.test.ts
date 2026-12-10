// The AI assistant from Telegram: telegramTurn (src/modules/assistant/telegram.ts)
// end to end against Postgres with a scripted stand-in for the Anthropic client
// (no network, no key), and the signed osbot route that carries it
// (POST /api/internal/osbot/assistant). Turns run as a test user, so the real
// owner's chats are never touched. `pnpm test:db`.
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
const { setClaudeClientForTests } = await import("@/lib/claude")
const { AssistantRefusal, telegramTurn } = await import("@/modules/assistant/telegram")
const { endTelegramConversation } = await import("@/modules/assistant/store")
const { assistantPOST, assistantNewPOST } = await import("@/modules/osbot/assistant-routes")

const admin = postgres(process.env.MIGRATION_DATABASE_URL!, { max: 1, onnotice: () => {} })
const app = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} })

const run = randomBytes(4).toString("hex")
const alice = `test-assistant-tg-${run}`
// The osbot route acts as the site owner; on a fresh database (CI) there is
// none, so the route tests get a stand-in owner, removed afterwards.
const standInOwner = `test-assistant-tg-owner-${run}`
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

function as<T>(fn: (sql: postgres.TransactionSql) => Promise<T>) {
  return app.begin(async (sql) => {
    await sql`select set_config('app.user_id', ${alice}, true)`
    return fn(sql)
  }) as Promise<T>
}

type Step = { content: unknown[]; stop_reason: string }

/** Answers the next requests with `steps`; returns the requests it saw. */
function scripted(steps: Step[]) {
  const requests: Record<string, unknown>[] = []
  setClaudeClientForTests({
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          requests.push(JSON.parse(JSON.stringify(params)))
          const step = steps.shift()
          if (!step) throw new Error("no more scripted steps")
          const listeners: ((t: string) => void)[] = []
          return {
            on(event: string, fn: (t: string) => void) {
              if (event === "text") listeners.push(fn)
              return this
            },
            async finalMessage() {
              for (const b of step.content as { type: string; text?: string }[]) if (b.type === "text") listeners.forEach((fn) => fn(b.text!))
              return {
                model: "claude-sonnet-5-5",
                content: step.content,
                stop_reason: step.stop_reason,
                usage: { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 },
              }
            },
          }
        },
      },
    },
  })
  return requests
}

const turn = (input: Parameters<typeof telegramTurn>[1]) => actAs(aliceViewer, () => telegramTurn(aliceViewer, input))

async function refusal(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    if (error instanceof AssistantRefusal) return { status: error.status, code: error.code }
    throw error
  }
  return null
}

const telegramChats = () => as((sql) => sql<{ id: string; title: string }[]>`select id, title from assistant_conversations where telegram order by created_at`)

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
  setClaudeClientForTests(null)
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.ASSISTANT_MONTHLY_LIMIT_USD
  await admin`delete from auth."user" where id = ${alice}`
  if (createdOwner) await admin`delete from auth."user" where id = ${standInOwner}`
  await Promise.all([admin.end(), app.end()])
})

describe("telegramTurn", () => {
  it("is off without ANTHROPIC_API_KEY", async () => {
    delete process.env.ANTHROPIC_API_KEY
    expect(await refusal(turn({ text: "hi" }))).toEqual({ status: 503, code: "ai_disabled" })
    expect(await telegramChats()).toEqual([])
  })

  it("answers in one ongoing conversation, reading as the owner", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real"
    await as((sql) => sql`insert into tasks_tasks (title, due_date) values (${`Pay rent ${run}`}, current_date)`)
    scripted([
      { content: [{ type: "text", text: "Checking." }, { type: "tool_use", id: "toolu_r", name: "tasks_search", input: { query: `rent ${run}` } }], stop_reason: "tool_use" },
      { content: [{ type: "text", text: "You have **Pay rent** due today." }], stop_reason: "end_turn" },
    ])
    const first = await turn({ text: "Is rent due?" })
    expect(first).toMatchObject({
      status: "done",
      text: "Checking.\n\nYou have **Pay rent** due today.",
      cards: [],
      results: [],
      notices: [],
    })
    expect(first.url).toMatch(new RegExp(`/app/assistant/${first.conversationId}$`))
    expect(await telegramChats()).toEqual([{ id: first.conversationId, title: "Is rent due?" }])

    // The next message continues it: Claude sees the earlier turn.
    const requests = scripted([{ content: [{ type: "text", text: "It's 15 000 Kč." }], stop_reason: "end_turn" }])
    const second = await turn({ text: "How much?" })
    expect(second.conversationId).toBe(first.conversationId)
    const sent = requests[0] as { messages: { role: string }[] }
    expect(sent.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"])
    const rows = await as((sql) => sql`select kind from assistant_messages where conversation_id = ${first.conversationId} order by seq`)
    expect(rows.map((r) => r.kind)).toEqual(["user", "assistant", "tool_results", "assistant", "user", "assistant"])
  })

  it("asks before writing: Cancel changes nothing, Confirm runs it, an old card is stale", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real"
    const title = `Call the bank ${run}`
    const write = (id: string) => [{ content: [{ type: "tool_use", id, name: "tasks_create", input: { title } }], stop_reason: "tool_use" }]
    const count = async () => (await as((sql) => sql`select count(*)::int as n from tasks_tasks where title = ${title}`))[0]!.n

    scripted(write("toolu_a"))
    const asked = await turn({ text: "Add a task: call the bank" })
    expect(asked.status).toBe("awaiting_confirmation")
    expect(asked.cards).toMatchObject([{ id: "toolu_a", title: "Create task", details: [{ label: "Title", value: title }], destructive: false }])
    expect(await count()).toBe(0)

    scripted([{ content: [{ type: "text", text: "OK, left it." }], stop_reason: "end_turn" }])
    const cancelled = await turn({ decision: "reject", card: "toolu_a" })
    expect(cancelled).toMatchObject({ status: "done", text: "OK, left it.", results: [{ id: "toolu_a", status: "declined" }] })
    expect(await count()).toBe(0)

    // Tapping the same card again: nothing open, nothing sent to Claude.
    scripted([])
    expect(await refusal(turn({ decision: "approve", card: "toolu_a" }))).toEqual({ status: 409, code: "stale" })

    scripted(write("toolu_b"))
    await turn({ text: "Actually, add it" })
    const requests = scripted([{ content: [{ type: "text", text: "Added." }], stop_reason: "end_turn" }])
    const confirmed = await turn({ decision: "approve", card: "toolu_b" })
    expect(confirmed).toMatchObject({ status: "done", text: "Added.", results: [{ id: "toolu_b", label: "Created task", summary: title, status: "approved" }] })
    expect(await count()).toBe(1)
    const last = (requests[0] as { messages: { content: { type: string; tool_use_id?: string }[] }[] }).messages.at(-1)!
    expect(last.content[0]).toMatchObject({ type: "tool_result", tool_use_id: "toolu_b" })
  })

  it("/new starts a fresh conversation and keeps the old one as a web chat", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real"
    const [before] = await telegramChats()
    expect(await actAs(aliceViewer, () => endTelegramConversation())).toBe(before!.id)
    expect(await actAs(aliceViewer, () => endTelegramConversation())).toBeNull()
    expect(await telegramChats()).toEqual([])

    const requests = scripted([{ content: [{ type: "text", text: "Hi!" }], stop_reason: "end_turn" }])
    const fresh = await turn({ text: "Hello again" })
    expect(fresh.conversationId).not.toBe(before!.id)
    expect((requests[0] as { messages: unknown[] }).messages).toHaveLength(1)
    const old = await as((sql) => sql`select telegram from assistant_conversations where id = ${before!.id}`)
    expect(old).toEqual([{ telegram: false }])
  })

  it("stops at the monthly budget, like the web chat", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real"
    process.env.ASSISTANT_MONTHLY_LIMIT_USD = "0.000001"
    scripted([])
    expect(await refusal(turn({ text: "Anything new?" }))).toEqual({ status: 402, code: "monthly_limit" })
    delete process.env.ASSISTANT_MONTHLY_LIMIT_USD
  })

  it("reports a failed API call as a notice instead of failing the request", async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real"
    scripted([]) // the stand-in throws: no more steps
    const failed = await turn({ text: "Still there?" })
    expect(failed.status).toBe("stopped")
    expect(failed.notices).toEqual([{ tone: "error", text: expect.any(String) }])
  })
})

// ---------------------------------------------------------------------------

function signed(path: string, body: unknown) {
  const raw = JSON.stringify(body)
  return new Request(`http://127.0.0.1:3303${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...signedHeaders(SECRET, { method: "POST", path, body: raw }) },
    body: raw,
  })
}

describe("POST /api/internal/osbot/assistant", () => {
  // Only refusals here: they stop before any conversation of the real owner is touched.
  it("refuses unsigned requests and bad input", async () => {
    const unsigned = await assistantPOST(new Request("http://127.0.0.1:3303/api/internal/osbot/assistant", { method: "POST", body: "{}" }))
    expect(unsigned.status).toBe(401)
    const empty = await assistantPOST(signed("/api/internal/osbot/assistant", { text: "   " }))
    expect(empty.status).toBe(400)
    const both = await assistantPOST(signed("/api/internal/osbot/assistant", { text: "hi", decision: "approve", card: "x" }))
    expect(both.status).toBe(400)
  })

  it("says the assistant is off without a key", async () => {
    delete process.env.ANTHROPIC_API_KEY
    const response = await assistantPOST(signed("/api/internal/osbot/assistant", { text: "hi" }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ error: "ai_disabled", message: expect.stringContaining("ANTHROPIC_API_KEY") })
  })

  it("has a signed /new", async () => {
    const unsigned = await assistantNewPOST(new Request("http://127.0.0.1:3303/api/internal/osbot/assistant/new", { method: "POST", body: "" }))
    expect(unsigned.status).toBe(401)
  })
})
