import { describe, expect, it } from "vitest"
import { hasUnsaved, shouldFollowServer, takesServerCopy } from "./use-autosave"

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

describe("takesServerCopy", () => {
  const knownAt = "2026-12-22T08:00:00.000Z"
  const later = "2026-12-22T08:05:00.000Z"
  const base = { gone: false, saving: false, serverAt: later, knownAt, unsaved: false }

  it("follows the server by default, for every editor that doesn't opt out", () => {
    expect(takesServerCopy(base)).toBe(true)
    expect(takesServerCopy({ ...base, follow: undefined })).toBe(true)
    expect(takesServerCopy({ ...base, follow: true })).toBe(true)
  })

  it("keeps its own value when the editor opts out", () => {
    expect(takesServerCopy({ ...base, follow: false })).toBe(false)
  })

  it("waits while a save is on its way: its answer says which copy is newer", () => {
    expect(takesServerCopy({ ...base, saving: true })).toBe(false)
  })

  it("never brings a deleted item back to life", () => {
    expect(takesServerCopy({ ...base, gone: true })).toBe(false)
  })

  it("never replaces typing that isn't saved yet", () => {
    expect(takesServerCopy({ ...base, unsaved: true })).toBe(false)
  })

  it("ignores its own save coming back with the page", () => {
    expect(takesServerCopy({ ...base, serverAt: knownAt })).toBe(false)
  })
})

describe("hasUnsaved", () => {
  const saved = { title: "Run a marathon", why: "" }

  it("is clean when the value is what the server has", () => {
    expect(hasUnsaved({ latest: { ...saved }, saved, touched: true })).toBe(false)
  })

  it("sees an edit still waiting for its save (or one the server refused)", () => {
    expect(hasUnsaved({ latest: { ...saved, why: "Health" }, saved, touched: true })).toBe(true)
  })

  it("counts a draft as unsaved only once it was typed in", () => {
    expect(hasUnsaved({ latest: saved, saved: null, touched: false })).toBe(false)
    expect(hasUnsaved({ latest: saved, saved: null, touched: true })).toBe(true)
  })
})
