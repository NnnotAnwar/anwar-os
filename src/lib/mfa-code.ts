// The sign-in's second step (src/core/auth-actions.ts verifyMfa). Pure, so it's unit-tested.

/** Authenticator apps show "123 456"; a code typed or pasted that way is the same code. */
export function normalizeMfaCode(code: string): string {
  return code.replace(/\s+/g, "")
}

export type MfaFailure = { error: string; expired?: boolean }

// Better Auth's two-factor error codes (plugins/two-factor/error-code) that
// mean the challenge itself is gone: it lasts 10 minutes and ends after too
// many wrong codes. No code can work after that; only a new sign-in.
const CHALLENGE_GONE = new Set(["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"])

/** What to show when verifying a code threw. */
export function mfaFailure(error: unknown): MfaFailure {
  const code = (error as { body?: { code?: unknown } } | null)?.body?.code
  if (typeof code === "string" && CHALLENGE_GONE.has(code)) {
    return { error: "This sign-in step has expired.", expired: true }
  }
  return { error: "That code didn't work. Wait for the next one or use a backup code." }
}
