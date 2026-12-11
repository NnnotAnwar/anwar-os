import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

const { claudeConfig } = await import("./claude")

describe("claudeConfig", () => {
  it("uses the key in production and in tests", () => {
    expect(claudeConfig({ NODE_ENV: "production", ANTHROPIC_API_KEY: "k" }).apiKey).toBe("k")
    expect(claudeConfig({ NODE_ENV: "test", ANTHROPIC_API_KEY: "k" }).apiKey).toBe("k")
  })

  it("keeps AI off in next dev unless AI_IN_DEV=1", () => {
    expect(claudeConfig({ NODE_ENV: "development", ANTHROPIC_API_KEY: "k" }).apiKey).toBeNull()
    expect(claudeConfig({ NODE_ENV: "development", ANTHROPIC_API_KEY: "k", AI_IN_DEV: "1" }).apiKey).toBe("k")
  })

  it("is off without a key", () => {
    expect(claudeConfig({ NODE_ENV: "production" }).apiKey).toBeNull()
  })
})
