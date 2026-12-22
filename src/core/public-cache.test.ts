import { beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

vi.mock("server-only", () => ({}))
const revalidateTag = vi.fn()
vi.mock("next/cache", () => ({ revalidateTag: (...args: unknown[]) => revalidateTag(...args) }))
const queueIndexNowSync = vi.fn()
vi.mock("@/modules/ops/lib/indexnow-queue", () => ({ queueIndexNowSync: () => queueIndexNowSync() }))

const { defineAction } = await import("@/core/module")
const { droppingPublicCache } = await import("./public-cache")

const actions = droppingPublicCache(["projects:public"], {
  list: defineAction({ description: "", kind: "read", input: z.object({}), handler: async () => ["a"] }),
  update: defineAction({
    description: "",
    kind: "write",
    input: z.object({ title: z.string() }),
    handler: async ({ title }) => {
      if (!title) throw new Error("no title")
      return { title }
    },
  }),
})

describe("droppingPublicCache", () => {
  beforeEach(() => {
    revalidateTag.mockReset()
    queueIndexNowSync.mockReset()
  })

  it("drops the public tags after a write, at once, whoever called it", async () => {
    expect(await actions.update.handler({ title: "Shiftella Game" })).toEqual({ title: "Shiftella Game" })
    expect(revalidateTag).toHaveBeenCalledExactlyOnceWith("projects:public", { expire: 0 })
  })

  it("queues an IndexNow sync with each public write", async () => {
    await actions.update.handler({ title: "Shiftella Game" })
    expect(queueIndexNowSync).toHaveBeenCalledOnce()
  })

  it("tells the proxy its published-slug sets are stale", async () => {
    const key = Symbol.for("anwar-os.published-slugs.generation")
    const g = globalThis as { [key]?: number }
    const before = g[key] ?? 0
    await actions.update.handler({ title: "Shiftella Game" })
    expect(g[key]).toBe(before + 1)
    await actions.list.handler({})
    expect(g[key]).toBe(before + 1)
  })

  it("leaves the cache alone for reads and failed writes", async () => {
    expect(await actions.list.handler({})).toEqual(["a"])
    await expect(actions.update.handler({ title: "" })).rejects.toThrow("no title")
    expect(revalidateTag).not.toHaveBeenCalled()
    expect(queueIndexNowSync).not.toHaveBeenCalled()
  })

  it("keeps the write's result when there's no request to drop the cache in", async () => {
    revalidateTag.mockImplementation(() => {
      throw new Error("Invariant: static generation store missing")
    })
    expect(await actions.update.handler({ title: "Script" })).toEqual({ title: "Script" })
  })

  it("skips the drop when the module says the write left the public site alone", async () => {
    const narrowed = droppingPublicCache(
      ["notes:public"],
      {
        create: defineAction({ description: "", kind: "write", input: z.object({}), handler: async () => ({ id: "n1" }) }),
        update: defineAction({
          description: "",
          kind: "write",
          input: z.object({ isPublic: z.boolean() }),
          handler: async ({ isPublic }) => ({ isPublic }),
        }),
      },
      { create: () => false, update: (result) => result.isPublic },
    )
    await narrowed.create.handler({})
    await narrowed.update.handler({ isPublic: false })
    expect(revalidateTag).not.toHaveBeenCalled()
    expect(queueIndexNowSync).not.toHaveBeenCalled()
    await narrowed.update.handler({ isPublic: true })
    expect(revalidateTag).toHaveBeenCalledExactlyOnceWith("notes:public", { expire: 0 })
    expect(queueIndexNowSync).toHaveBeenCalledOnce()
  })

  it("keeps each action's description, kind and input", () => {
    expect(actions.update.kind).toBe("write")
    expect(actions.list.kind).toBe("read")
    expect(actions.update.input.safeParse({ title: "x" }).success).toBe(true)
  })
})
