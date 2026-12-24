import { describe, expect, it } from "vitest"
import { redirect } from "next/navigation"
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error"
import { ACTION_STALE, ACTION_THREW, actionFailed, createInFlight, keepBusy, keepBusyIds, safeAction } from "./optimistic"
import { isStale } from "./stale-page"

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

describe("createInFlight", () => {
  it("drops a second call made while the first is running, then lets the next one through", async () => {
    const once = createInFlight()
    let calls = 0
    let finish = () => {}
    const save = () =>
      once(async () => {
        calls++
        await new Promise<void>((resolve) => (finish = resolve))
        return calls
      })
    const first = save()
    // The double tap, in the same frame: nothing has rendered "saving" yet.
    await expect(save()).resolves.toBeUndefined()
    expect(calls).toBe(1)
    finish()
    await expect(first).resolves.toBe(1)
    const third = save()
    finish()
    await expect(third).resolves.toBe(2)
  })

  it("lets the next call through after one that threw", async () => {
    const once = createInFlight()
    await expect(once(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
    await expect(once(async () => "next")).resolves.toBe("next")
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

  it("says to reload, not to check the connection, when the server doesn't know the action after a deploy", async () => {
    expect(isStale()).toBe(false)
    const result = await safeAction(async (): Promise<{ ok: true }> => {
      throw new UnrecognizedActionError('Server Action "40a2" was not found on the server.')
    })
    expect(result).toEqual({ ok: false, error: ACTION_STALE })
    expect(isStale()).toBe(true)
  })

  it("lets an action's redirect() reach the router instead of reporting a failure", async () => {
    await expect(
      safeAction(async () => {
        redirect("/app/goals")
      }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") })
  })

  it("tells a failure apart from an action that returns nothing", () => {
    expect(actionFailed(undefined)).toBe(false)
    expect(actionFailed({ ok: true })).toBe(false)
    expect(actionFailed({ ok: false, error: ACTION_THREW })).toBe(true)
  })
})
