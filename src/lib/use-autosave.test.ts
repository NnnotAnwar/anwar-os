import { describe, expect, it } from "vitest"
import { shouldFollowServer } from "./use-autosave"

describe("shouldFollowServer", () => {
  const knownAt = "2026-12-22T08:00:00.000Z"
  const later = "2026-12-22T08:05:00.000Z"

  it("takes a newer copy saved elsewhere when nothing here is unsaved", () => {
    expect(shouldFollowServer({ serverAt: later, knownAt, unsaved: false })).toBe(true)
    // First save ever happened elsewhere (e.g. over MCP) while the page was open.
    expect(shouldFollowServer({ serverAt: later, knownAt: null, unsaved: false })).toBe(true)
  })

  it("never replaces unsaved local edits", () => {
    expect(shouldFollowServer({ serverAt: later, knownAt, unsaved: true })).toBe(false)
  })

  it("ignores the editor's own save coming back, and an older copy arriving late", () => {
    expect(shouldFollowServer({ serverAt: knownAt, knownAt, unsaved: false })).toBe(false)
    expect(shouldFollowServer({ serverAt: knownAt, knownAt: later, unsaved: false })).toBe(false)
  })

  it("has nothing to take before the server has a copy", () => {
    expect(shouldFollowServer({ serverAt: null, knownAt: null, unsaved: false })).toBe(false)
  })
})
