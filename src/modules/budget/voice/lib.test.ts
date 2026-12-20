import { beforeEach, describe, expect, it, vi } from "vitest"
import { entryLine, type EntryOutput } from "./lib"

// Spoken amounts for the expense bot: Claude's fields → the bot's entry syntax,
// and the one call behind it with a scripted client (never the real API). The
// signed route runs against Postgres in db/tests/budget-voice.test.ts.

vi.mock("server-only", () => ({}))
const recordUsage = vi.hoisted(() => vi.fn<(entry: unknown) => Promise<void>>(async () => {}))
vi.mock("@/core/ai-usage", () => ({ recordUsage }))

const { normalizeEntry } = await import("./normalize")

const out = (over: Partial<EntryOutput> = {}): EntryOutput => ({
  is_entry: true,
  income: false,
  amount: 250,
  currency: null,
  note: "кофе",
  yesterday: false,
  ...over,
})

describe("entryLine", () => {
  it("writes what the bot's parser reads as if typed", () => {
    expect(entryLine(out())).toBe("250 кофе")
    expect(entryLine(out({ note: "coffee" }))).toBe("250 coffee")
    expect(entryLine(out({ income: true, amount: 25000, note: "зарплата" }))).toBe("+25000 зарплата")
    expect(entryLine(out({ amount: 100, currency: "EUR", note: "обед" }))).toBe("100 eur обед")
    expect(entryLine(out({ amount: 12.5, note: null }))).toBe("12.50")
    expect(entryLine(out({ amount: 99.999, note: "  Káva \n s sebou. " }))).toBe("100 Káva s sebou")
    expect(entryLine(out({ yesterday: true }))).toBe("250 кофе yesterday")
  })

  it("has no line without an amount that was said", () => {
    expect(entryLine(out({ is_entry: false }))).toBeNull()
    expect(entryLine(out({ amount: null }))).toBeNull()
    expect(entryLine(out({ amount: 0 }))).toBeNull()
    expect(entryLine(out({ amount: -5 }))).toBeNull()
    expect(entryLine(out({ amount: 0.001 }))).toBeNull()
    expect(entryLine(out({ amount: 5e9 }))).toBeNull()
    expect(entryLine(out({ amount: Number.NaN }))).toBeNull()
  })

  it("keeps a sign or punctuation in the note from changing the entry", () => {
    expect(entryLine(out({ note: "+ - зарплата!" }))).toBe("250 зарплата")
    expect(entryLine(out({ note: "   " }))).toBe("250")
    expect(entryLine(out({ note: "x".repeat(300) }))!.length).toBe(4 + 120)
  })
})

// ---------------------------------------------------------------------------

const USAGE = { input_tokens: 420, output_tokens: 60 }

function client(reply: { parsed?: EntryOutput | null; stop_reason?: string; model?: string } | Error) {
  const parse = vi.fn<(body: unknown) => Promise<unknown>>(async () => {
    if (reply instanceof Error) throw reply
    return { model: reply.model ?? "claude-haiku-5-5", stop_reason: reply.stop_reason ?? "end_turn", usage: USAGE, parsed_output: reply.parsed ?? null }
  })
  return { parse, client: { messages: { parse } } as never }
}

beforeEach(() => recordUsage.mockClear())

describe("normalizeEntry", () => {
  it("makes one small low-effort call with the transcript as data, and logs it as kind entry", async () => {
    const { parse, client: c } = client({ parsed: out({ income: true, amount: 25000, note: "зарплата" }) })
    expect(await normalizeEntry(c, "claude-haiku-5-5", "Плюс двадцать пять тысяч  зарплата.")).toBe("+25000 зарплата")
    expect(parse).toHaveBeenCalledOnce()
    const body = parse.mock.calls[0]![0] as { model: string; max_tokens: number; output_config: { effort: string }; system: string; messages: { content: string }[]; tools?: unknown }
    expect(body).toMatchObject({ model: "claude-haiku-5-5", output_config: { effort: "low" } })
    expect(body.max_tokens).toBeLessThanOrEqual(2048)
    expect(body.tools).toBeUndefined()
    expect(body.system).toMatch(/Never guess/)
    expect(body.messages[0]!.content).toBe("<transcript>\nПлюс двадцать пять тысяч зарплата.\n</transcript>")
    expect(recordUsage).toHaveBeenCalledWith({ kind: "entry", model: "claude-haiku-5-5", usage: USAGE })
  })

  it("is no entry when Claude says so, refuses or runs out, but the call is still logged", async () => {
    expect(await normalizeEntry(client({ parsed: out({ is_entry: false, amount: null }) }).client, "m", "remind me to call mum")).toBeNull()
    expect(await normalizeEntry(client({ parsed: null, stop_reason: "refusal" }).client, "m", "x")).toBeNull()
    expect(await normalizeEntry(client({ parsed: out(), stop_reason: "max_tokens" }).client, "m", "x")).toBeNull()
    expect(recordUsage).toHaveBeenCalledTimes(3)
  })

  it("doesn't call Claude for an empty or long transcript", async () => {
    const { parse, client: c } = client({ parsed: out() })
    expect(await normalizeEntry(c, "m", "   ")).toBeNull()
    expect(await normalizeEntry(c, "m", "слово ".repeat(200))).toBeNull()
    expect(parse).not.toHaveBeenCalled()
  })

  it("passes API failures on to the route", async () => {
    await expect(normalizeEntry(client(new Error("boom")).client, "m", "сто кофе")).rejects.toThrow("boom")
    expect(recordUsage).not.toHaveBeenCalled()
  })
})
