import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Block, StoredMessage } from "./lib/history"

// telegramTurn with the engine, the store and the limits faked: what a photo
// from Telegram turns into. db/tests/assistant-telegram.test.ts runs whole
// turns against Postgres.

const state = vi.hoisted(() => ({
  stored: [] as { kind: string; content: unknown[]; meta: Record<string, unknown> }[],
  turnHistory: [] as unknown[],
  start: null as unknown,
  title: "",
}))

vi.mock("server-only", () => ({}))
vi.mock("@/core/module", () => ({ modulesFor: () => [{ id: "assistant" }] }))
vi.mock("@/modules/_registry", () => ({ modules: [] }))
vi.mock("@/lib/claude", () => ({
  claudeClient: () => ({}),
  claudeConfig: () => ({ apiKey: "test", chatModel: "claude-test", chatEffort: "low", maxTokens: 1000 }),
  describeClaudeError: () => "failed",
}))
vi.mock("./limits", () => ({ DISABLED_MESSAGE: "off", rateLimited: async () => null, overMonthlyLimit: async () => null }))
vi.mock("./tools", () => ({ loadTools: async () => ({}) }))
vi.mock("./store", () => ({
  getTelegramConversation: async () => null,
  createConversation: async (title: string) => {
    state.title = title
    return { id: "c1", model: "claude-test", pending: null }
  },
  conversationStore: () => ({
    async append(kind: string, content: unknown[], meta: Record<string, unknown>) {
      state.stored.push({ kind, content, meta })
      return { id: `m${state.stored.length}`, kind, content, meta }
    },
    async setPending() {},
    async usage() {},
  }),
}))
// The engine stores the user message, then (here) answers from what this turn sees.
vi.mock("./engine", () => ({
  runTurn: async (o: {
    start: { kind: "message"; blocks: Block[]; text: string; hasImage: boolean }
    store: { append: (kind: string, content: Block[], meta: StoredMessage["meta"]) => Promise<StoredMessage> }
  }) => {
    state.start = o.start
    const saved = await o.store.append("user", o.start.blocks, { text: o.start.text, hasImage: o.start.hasImage })
    state.turnHistory.push(saved)
    await o.store.append("assistant", [{ type: "text", text: "A receipt for 250 CZK." }], {})
    return "done"
  },
}))

const { PHOTO_NOTE, telegramInput, telegramTurn, AssistantRefusal } = await import("./telegram")

const owner = { id: "u1", role: "owner", timezone: "Europe/Prague" } as Parameters<typeof telegramTurn>[0]
// A JPEG's first bytes are enough for the sniffer.
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]).toString("base64")

beforeEach(() => {
  state.stored = []
  state.turnHistory = []
  state.start = null
  state.title = ""
})

describe("telegramInput", () => {
  it("takes text, a photo, or both, and refuses neither", () => {
    expect(telegramInput.safeParse({ text: "Hi" }).success).toBe(true)
    expect(telegramInput.safeParse({ image: JPEG }).data).toEqual({ text: "", image: JPEG })
    expect(telegramInput.safeParse({ text: "What is this?", image: JPEG }).success).toBe(true)
    expect(telegramInput.safeParse({ text: "  " }).success).toBe(false)
    expect(telegramInput.safeParse({ text: "Hi", extra: 1 }).success).toBe(false)
    expect(telegramInput.safeParse({ decision: "approve", card: "toolu_1" }).success).toBe(true)
  })
})

describe("a photo in a Telegram turn", () => {
  it("is seen this turn and never stored", async () => {
    const reply = await telegramTurn(owner, telegramInput.parse({ text: "How much was this?", image: JPEG }))
    expect(reply.text).toBe("A receipt for 250 CZK.")
    expect(state.start).toMatchObject({ hasImage: true, text: "How much was this?" })

    // This turn's steps see the photo, first.
    const seen = (state.turnHistory[0] as StoredMessage).content
    expect(seen[0]).toEqual({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: JPEG } })
    expect(seen.at(-1)).toEqual({ type: "text", text: "How much was this?" })

    // The stored message has a note in its place, and the web chat shows 📷.
    const [user] = state.stored
    expect(JSON.stringify(user)).not.toContain(JPEG)
    expect(user!.content[0]).toEqual({ type: "text", text: PHOTO_NOTE })
    expect(user!.meta).toEqual({ text: "📷 How much was this?", hasImage: false })
    expect(state.title).toBe("How much was this?")
  })

  it("can come without words", async () => {
    await telegramTurn(owner, telegramInput.parse({ image: JPEG }))
    expect((state.start as { blocks: Block[] }).blocks.at(-1)).toEqual({ type: "text", text: "(photo)" })
    expect(state.stored[0]!.meta).toEqual({ text: "📷 Photo", hasImage: false })
    expect(state.title).toBe("Photo")
  })

  it("refuses what isn't an image before the turn runs", async () => {
    const promise = telegramTurn(owner, telegramInput.parse({ text: "Hi", image: Buffer.from("not an image").toString("base64") }))
    await expect(promise).rejects.toBeInstanceOf(AssistantRefusal)
    await expect(promise).rejects.toMatchObject({ status: 400, code: "bad_image" })
    expect(state.stored).toEqual([])
  })

  it("leaves a turn without a photo as it was", async () => {
    await telegramTurn(owner, telegramInput.parse({ text: "Is rent due?" }))
    expect(state.stored[0]!.meta).toEqual({ text: "Is rent due?", hasImage: false })
    expect(state.stored[0]!.content.some((b) => (b as Block).type === "image")).toBe(false)
  })
})
