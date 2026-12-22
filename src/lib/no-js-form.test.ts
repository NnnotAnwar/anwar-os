import { beforeEach, describe, expect, it, vi } from "vitest"

const refresh = vi.fn()
let requestHeaders = new Headers()
vi.mock("next/cache", () => ({ refresh: () => refresh() }))
vi.mock("next/headers", () => ({ headers: async () => requestHeaders }))

const { renderForNoJsPost } = await import("./no-js-form")

describe("renderForNoJsPost", () => {
  beforeEach(() => refresh.mockClear())

  it("marks a plain (no-JavaScript) form POST for a page render", async () => {
    requestHeaders = new Headers({ "content-type": "multipart/form-data; boundary=x" })
    await renderForNoJsPost()
    expect(refresh).toHaveBeenCalledOnce()
  })

  it("leaves a scripted submit (Next-Action header) alone", async () => {
    requestHeaders = new Headers({ "next-action": "7f00" })
    await renderForNoJsPost()
    expect(refresh).not.toHaveBeenCalled()
  })
})
