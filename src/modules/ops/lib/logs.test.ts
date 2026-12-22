import { describe, expect, it } from "vitest"
import { readLogLines } from "./logs"

describe("readLogLines", () => {
  it("passes the agent's lines through", () => {
    const lines = [
      { ts: "2026-12-22T10:00:00Z", stream: "stdout", text: "ready" },
      { ts: "2026-12-22T10:00:01Z", stream: "stderr", text: "warn" },
    ]
    expect(readLogLines({ lines })).toEqual(lines)
  })

  it("is null for an answer that isn't a log tail", () => {
    expect(readLogLines({ services: [], agent: { version: "1" } })).toBeNull()
    expect(readLogLines({ lines: "nope" })).toBeNull()
    expect(readLogLines(null)).toBeNull()
    expect(readLogLines("<html>")).toBeNull()
  })

  it("drops lines without text and fills in what's missing", () => {
    expect(readLogLines({ lines: [null, { ts: 1 }, { text: "x", stream: "other" }] })).toEqual([{ ts: "", stream: "stdout", text: "x" }])
  })
})
