import { describe, expect, it } from "vitest"
import { mfaFailure, normalizeMfaCode } from "./mfa-code"

describe("normalizeMfaCode", () => {
  it("drops the spaces authenticator apps show", () => {
    expect(normalizeMfaCode(" 123 456 ")).toBe("123456")
    expect(normalizeMfaCode("ABCDE-12345")).toBe("ABCDE-12345")
  })
})

describe("mfaFailure", () => {
  it("says the sign-in expired when the challenge is gone", () => {
    expect(mfaFailure({ body: { code: "INVALID_TWO_FACTOR_COOKIE" } })).toMatchObject({ expired: true })
    expect(mfaFailure({ body: { code: "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE" } })).toMatchObject({ expired: true })
  })

  it("asks for another code otherwise", () => {
    expect(mfaFailure({ body: { code: "INVALID_CODE" } }).expired).toBeUndefined()
    expect(mfaFailure(new Error("boom")).expired).toBeUndefined()
    expect(mfaFailure(null).expired).toBeUndefined()
  })
})
