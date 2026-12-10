import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PlanFacts } from "./lib/plan"

// The one Claude call behind the brief's plan, with a scripted client (never
// the real API): what is sent, what is logged, and how answers become a plan.
// The cache, the cap and the timeout run against Postgres in
// db/tests/osbot-brief-plan.test.ts.

vi.mock("server-only", () => ({}))
const recordUsage = vi.hoisted(() => vi.fn<(entry: unknown) => Promise<void>>(async () => {}))
vi.mock("@/core/ai-usage", () => ({ recordUsage }))
vi.mock("@/core/auth", () => ({ asViewer: vi.fn() }))
vi.mock("@/db/schema", () => ({ osbotBriefPlans: {} }))
vi.mock("@/modules/assistant/limits", () => ({ overMonthlyLimit: vi.fn() }))

const { writePlan } = await import("./brief-plan")

const FACTS: PlanFacts = {
  label: "Wednesday 25 Nov",
  now: "07:58",
  timezone: "Europe/Prague",
  weather: null,
  events: [{ time: "09:00 – 17:00", title: "Work shift", location: "" }],
  tasks: [{ title: "Call the bank", time: null }],
  tasksToday: 1,
  overdue: [],
  overdueCount: 0,
  habits: [],
  money: [],
  payments: [],
}

const USAGE = { input_tokens: 700, output_tokens: 90, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

function client(reply: { text?: string; stop_reason?: string; model?: string } | Error) {
  const create = vi.fn<(body: unknown, options?: unknown) => Promise<unknown>>(async () => {
    if (reply instanceof Error) throw reply
    return {
      model: reply.model ?? "claude-sonnet-5-5",
      stop_reason: reply.stop_reason ?? "end_turn",
      usage: USAGE,
      content: [{ type: "thinking", thinking: "", signature: "s" }, ...(reply.text === undefined ? [] : [{ type: "text", text: reply.text }])],
    }
  })
  return { create, client: { beta: { messages: { create } } } as never }
}

beforeEach(() => {
  recordUsage.mockClear()
})

describe("writePlan", () => {
  it("makes one small low-effort call with no tools, and logs it as kind plan", async () => {
    const { create, client: c } = client({ text: "- Call the bank before the shift.\n- Lunch break: stretch." })
    expect(await writePlan(c, "claude-sonnet-5-5", FACTS)).toBe("Call the bank before the shift.\nLunch break: stretch.")
    expect(create).toHaveBeenCalledTimes(1)
    const [body, options] = create.mock.calls[0] as [Record<string, unknown>, Record<string, unknown>]
    expect(body).toMatchObject({ model: "claude-sonnet-5-5", output_config: { effort: "low" }, fallbacks: "default" })
    expect(body.max_tokens).toBeLessThanOrEqual(400)
    expect(body.tools).toBeUndefined()
    expect(String(body.system)).toMatch(/<brief_data>/)
    expect((body.messages as { content: string }[])[0]!.content).toMatch(/Work shift/)
    // No SDK retries, and a hard stop of its own.
    expect(options).toMatchObject({ maxRetries: 0 })
    expect(Number(options.timeout)).toBeGreaterThan(0)
    expect(recordUsage).toHaveBeenCalledWith({ kind: "plan", model: "claude-sonnet-5-5", usage: USAGE })
  })

  it("logs the model that answered (a fallback after a refusal)", async () => {
    const { client: c } = client({ text: "One thing at a time.", model: "claude-sonnet-5" })
    await writePlan(c, "claude-sonnet-5-5", FACTS)
    expect(recordUsage.mock.calls[0]![0]).toMatchObject({ model: "claude-sonnet-5" })
  })

  it("a refusal or an empty answer is no plan, but still logged", async () => {
    expect(await writePlan(client({ text: "I can't help with that.", stop_reason: "refusal" }).client, "m", FACTS)).toBeNull()
    expect(await writePlan(client({}).client, "m", FACTS)).toBeNull()
    expect(recordUsage).toHaveBeenCalledTimes(2)
  })

  it("an answer cut at max_tokens loses its last, unfinished line", async () => {
    const { client: c } = client({ text: "Bank first.\nThen the shi", stop_reason: "max_tokens" })
    expect(await writePlan(c, "m", FACTS)).toBe("Bank first.")
  })

  it("a failed call throws (the caller turns it into no plan) and logs nothing", async () => {
    await expect(writePlan(client(new Error("429 rate_limit_error")).client, "m", FACTS)).rejects.toThrow("429")
    expect(recordUsage).not.toHaveBeenCalled()
  })
})
