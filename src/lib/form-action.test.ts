import { describe, expect, it } from "vitest"
import { redirect } from "next/navigation"
import { contactUnreachable, emptyValues } from "@/modules/feedback/contact/schema"
import { catchFormThrow, mfaUnreachable, signInUnreachable, UNREACHABLE } from "./form-action"

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

describe("catchFormThrow", () => {
  it("passes the action's state through", async () => {
    const action = catchFormThrow(async (_state: { n: number }, data) => ({ n: Number(data.get("n")) }), () => ({ n: -1 }))
    await expect(action({ n: 0 }, form({ n: "3" }))).resolves.toEqual({ n: 3 })
  })

  it("turns a throw (no network, a stale action) into the fallback state", async () => {
    const action = catchFormThrow(
      async (): Promise<{ error?: string }> => {
        throw new TypeError("Failed to fetch")
      },
      () => ({ error: "offline" }),
    )
    await expect(action({}, form({}))).resolves.toEqual({ error: "offline" })
  })

  it("lets redirect() reach the router", async () => {
    const action = catchFormThrow(
      async (): Promise<{ error?: string }> => {
        redirect("/app")
      },
      () => ({ error: "offline" }),
    )
    await expect(action({}, form({}))).rejects.toMatchObject({ digest: expect.stringContaining("NEXT_REDIRECT") })
  })
})

describe("the fallbacks after a throw", () => {
  it("keeps the typed email on sign-in, never the password", () => {
    const state = signInUnreachable({}, form({ email: "me@example.com", password: "hunter2", next: "/app" }))
    expect(state).toEqual({ error: UNREACHABLE, email: "me@example.com" })
    expect(JSON.stringify(state)).not.toContain("hunter2")
  })

  it("says the same on the 2FA step", () => {
    expect(mfaUnreachable()).toEqual({ error: UNREACHABLE })
  })

  it("keeps everything typed in the contact form, and its token", () => {
    const fields = { topic: "job", name: "Jana", email: "jana@example.com", company: "", message: "Hello there, a role." }
    const state = contactUnreachable({ status: "idle", values: emptyValues }, form({ ...fields, token: "t1", website: "" }))
    expect(state).toMatchObject({ status: "error", values: fields, token: "t1" })
  })
})
