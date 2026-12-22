import { describe, expect, it } from "vitest"
import { ACTION_THREW, keepBusy, keepBusyIds, safeAction } from "./optimistic"

describe("keepBusy", () => {
  it("drops entries whose write has finished", () => {
    expect(keepBusy({ a: 1, b: 2 }, new Set(["b"]))).toEqual({ b: 2 })
    expect(keepBusyIds(new Set(["a", "b"]), new Set(["a"]))).toEqual(new Set(["a"]))
  })

  it("returns the same object when nothing changes, so a render doesn't loop", () => {
    const entries = { a: 1 }
    const ids = new Set(["a"])
    expect(keepBusy(entries, new Set(["a"]))).toBe(entries)
    expect(keepBusyIds(ids, new Set(["a", "c"]))).toBe(ids)
  })

  it("clears everything when nothing is in flight", () => {
    expect(keepBusy({ a: 1 }, new Set())).toEqual({})
    expect(keepBusyIds(new Set(["a"]), new Set()).size).toBe(0)
  })
})

describe("safeAction", () => {
  it("passes the action's own result through", async () => {
    await expect(safeAction(async () => ({ ok: true as const, n: 1 }))).resolves.toEqual({ ok: true, n: 1 })
    await expect(safeAction(async () => ({ ok: false as const, error: "Nope" }))).resolves.toEqual({
      ok: false,
      error: "Nope",
    })
  })

  it("turns a throw (no network, a 500) into a failed result instead of rethrowing", async () => {
    const result = await safeAction(async (): Promise<{ ok: true }> => {
      throw new TypeError("Failed to fetch")
    })
    expect(result).toEqual({ ok: false, error: ACTION_THREW })
  })
})
