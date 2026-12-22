"use server"

import { revalidatePath } from "next/cache"
import { headers } from "next/headers"
import { redirect } from "next/navigation"
import QRCode from "qrcode"
import { z } from "zod"
import { isSessionFresh } from "@/core/api-tokens/server"
import { db } from "@/db"
import { auth } from "@/lib/auth"
import { readAuthEnv } from "@/lib/auth-config"
import { mfaFailure, normalizeMfaCode } from "@/lib/mfa-code"
import { renderForNoJsPost } from "@/lib/no-js-form"
import { clientIp, consumeRateLimit, retryMessage, SIGN_IN_LIMITS, type RateRule } from "@/lib/rate-limit"
import { safeNext } from "@/lib/safe-next"

/**
 * `email` comes back on a failed sign-in: React empties the form after every
 * submit, so the field refills from it. `expired`: the 2FA step timed out, only
 * a new sign-in helps.
 */
export type AuthFormState = { error?: string; email?: string; expired?: boolean }

/**
 * A new or ended session changes what every private page shows (including
 * whether the sign-in is recent): drop the client router's cached copies.
 */
function dropCachedPages() {
  revalidatePath("/app", "layout")
}

/**
 * These actions call auth.api.* directly, which skips Better Auth's HTTP rate
 * limiter, so they count attempts themselves (auth.rate_limit, in Postgres).
 * Every attempt counts, successful or not. Returns the error to show, if any.
 */
async function overLimit(checks: [key: string, rule: RateRule][]): Promise<string | null> {
  // Same switch as Better Auth's limiter: on in production, AUTH_RATE_LIMIT overrides.
  if (!readAuthEnv().rateLimit) return null
  try {
    for (const [key, rule] of checks) {
      const { allowed, retryAfter } = await consumeRateLimit(db, key, rule)
      if (!allowed) return retryMessage(retryAfter)
    }
    return null
  } catch (error) {
    // Fail closed: without a working counter, don't take password guesses.
    console.error("rate limit check failed", error)
    return "Sign-in is unavailable right now. Try again in a minute."
  }
}

const credentials = z.object({
  email: z.email(),
  password: z.string().min(1),
  next: z.string().optional(),
})

export async function signIn(prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  // A success redirects (throws) on through; a refusal comes back as the form's state.
  const state = await attemptSignIn(prev, formData)
  await renderForNoJsPost()
  return state
}

async function attemptSignIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const typed = formData.get("email")
  const email = typeof typed === "string" ? typed.slice(0, 320) : undefined
  const parsed = credentials.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { error: "Enter a valid email and password.", email }

  const requestHeaders = await headers()
  const limited = await overLimit([
    [`sign-in:ip:${clientIp(requestHeaders)}`, SIGN_IN_LIMITS.ip],
    [`sign-in:account:${parsed.data.email.toLowerCase()}`, SIGN_IN_LIMITS.account],
  ])
  if (limited) return { error: limited, email }

  let needsSecondFactor = false
  try {
    const result = await auth.api.signInEmail({
      body: { email: parsed.data.email, password: parsed.data.password },
      headers: requestHeaders,
    })
    // With 2FA on, Better Auth issues a short-lived 2FA cookie instead of a session.
    needsSecondFactor = "twoFactorRedirect" in result && Boolean(result.twoFactorRedirect)
  } catch {
    return { error: "Invalid email or password.", email }
  }

  const next = safeNext(parsed.data.next)
  if (needsSecondFactor) redirect(`/login/mfa?next=${encodeURIComponent(next)}`)
  dropCachedPages()
  redirect(next)
}

const mfaInput = z.object({
  code: z.string().trim().min(6, "Enter the 6-digit code or a backup code."),
  next: z.string().optional(),
})

export async function verifyMfa(prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const state = await attemptMfa(prev, formData)
  await renderForNoJsPost()
  return state
}

async function attemptMfa(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const parsed = mfaInput.safeParse(Object.fromEntries(formData))
  if (!parsed.success) return { error: parsed.error.issues[0]?.message }

  const code = normalizeMfaCode(parsed.data.code)
  const requestHeaders = await headers()
  const limited = await overLimit([[`mfa:ip:${clientIp(requestHeaders)}`, SIGN_IN_LIMITS.mfa]])
  if (limited) return { error: limited }
  try {
    // Six digits is a TOTP code; anything else is treated as a backup code.
    if (/^\d{6}$/.test(code)) {
      await auth.api.verifyTOTP({ body: { code }, headers: requestHeaders })
    } else {
      await auth.api.verifyBackupCode({ body: { code }, headers: requestHeaders })
    }
  } catch (error) {
    return mfaFailure(error)
  }
  dropCachedPages()
  redirect(safeNext(parsed.data.next))
}

export async function signOut() {
  await auth.api.signOut({ headers: await headers() })
  dropCachedPages()
  redirect("/login")
}

// ---------------------------------------------------------------------------
// Two-factor setup (settings page)
// ---------------------------------------------------------------------------

export type EnrollResult =
  | { ok: true; qrSvg: string; secret: string; backupCodes: string[] }
  | { ok: false; error: string }

const password = z.string().min(1, "Enter your password.")

export async function startTwoFactorSetup(rawPassword: string): Promise<EnrollResult> {
  const parsed = password.safeParse(rawPassword)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message }
  try {
    const result = await auth.api.enableTwoFactor({
      body: { password: parsed.data, method: "totp" },
      headers: await headers(),
    })
    if (result.method !== "totp") return { ok: false, error: "Authenticator setup isn't available." }
    const { totpURI, backupCodes } = result
    const secret = new URL(totpURI).searchParams.get("secret") ?? ""
    const qrSvg = await QRCode.toString(totpURI, { type: "svg", margin: 1 })
    return { ok: true, qrSvg, secret, backupCodes }
  } catch {
    return { ok: false, error: "Wrong password." }
  }
}

export async function confirmTwoFactorSetup(typed: string): Promise<{ ok: boolean; error?: string }> {
  const code = normalizeMfaCode(typed)
  if (!/^\d{6}$/.test(code)) return { ok: false, error: "Enter the 6-digit code." }
  try {
    await auth.api.verifyTOTP({ body: { code }, headers: await headers() })
    return { ok: true }
  } catch {
    return { ok: false, error: "That code didn't work. Try the next one." }
  }
}

// ---------------------------------------------------------------------------
// Sign-in methods (settings page). Adding a passkey and connecting Google run
// in the browser (src/lib/auth-client.ts); these are the server-side parts.
// ---------------------------------------------------------------------------

export type MethodResult = { ok: true } | { ok: false; error: string; reauth?: boolean }

function isNotFresh(e: unknown) {
  const body = (e as { body?: { code?: string } })?.body
  return body?.code === "SESSION_NOT_FRESH"
}

const REAUTH_MESSAGE = "For your security, sign in again before changing how you sign in."
const reauthError: MethodResult = { ok: false, reauth: true, error: REAUTH_MESSAGE }

/** Signs out and sends the owner back to Settings through the sign-in page. */
export async function confirmIdentity() {
  await auth.api.signOut({ headers: await headers() })
  dropCachedPages()
  redirect("/login?next=/app/settings&reauth=1")
}

export async function disconnectGoogle(): Promise<MethodResult> {
  const requestHeaders = await headers()
  try {
    const accounts = await auth.api.listUserAccounts({ headers: requestHeaders })
    const google = accounts.find((a) => a.providerId === "google")
    if (!google) return { ok: true }
    await auth.api.unlinkAccount({ body: { accountId: google.id }, headers: requestHeaders })
    return { ok: true }
  } catch (e) {
    if (isNotFresh(e)) return reauthError
    return { ok: false, error: "Couldn't disconnect Google. Try again." }
  }
}

const passkeyName = z.string().trim().min(1, "Give the passkey a name.").max(60, "Keep the name under 60 characters.")

export async function renamePasskey(id: string, rawName: string): Promise<MethodResult> {
  const parsed = passkeyName.safeParse(rawName)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message }
  try {
    await auth.api.updatePasskey({ body: { id, name: parsed.data }, headers: await headers() })
    return { ok: true }
  } catch {
    return { ok: false, error: "Couldn't rename the passkey." }
  }
}

export async function removePasskey(id: string): Promise<MethodResult> {
  // Better Auth checks only that a session exists; removing a way to sign in
  // asks for a recent sign-in, like adding one.
  if (!(await isSessionFresh())) return reauthError
  try {
    await auth.api.deletePasskey({ body: { id }, headers: await headers() })
    return { ok: true }
  } catch {
    return { ok: false, error: "Couldn't remove the passkey." }
  }
}

export async function turnOffTwoFactor(rawPassword: string): Promise<{ ok: boolean; error?: string; reauth?: boolean }> {
  const parsed = password.safeParse(rawPassword)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]!.message }
  // A stolen session plus the password must not be enough to drop 2FA.
  if (!(await isSessionFresh())) return reauthError
  try {
    await auth.api.disableTwoFactor({ body: { password: parsed.data }, headers: await headers() })
    return { ok: true }
  } catch {
    return { ok: false, error: "Wrong password." }
  }
}
