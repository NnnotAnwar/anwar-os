// Recent sign-in (freshAge) on Better Auth's own HTTP routes. Settings' server
// actions check it themselves, but /api/auth/* is reachable directly with the
// session cookie: a stolen session (plus the password, where one is asked for)
// must not be able to read the TOTP secret, mint backup codes, drop 2FA,
// remove a passkey or change the password there either.
import { afterAll, beforeEach, describe, expect, it } from "vitest"
import { BASE, Browser, createUser, json, openDatabases, testAuth, totp } from "./support/auth-harness"
import { SoftAuthenticator } from "./support/soft-authenticator"

const { admin, app, db } = openDatabases()
const auth = testAuth(db, { googleClientId: undefined, googleClientSecret: undefined })

const users: string[] = []
let owner: Awaited<ReturnType<typeof createUser>>

beforeEach(async () => {
  owner = await createUser(admin, "fresh-owner")
  users.push(owner.id)
})

afterAll(async () => {
  await admin`delete from auth."user" where id in ${admin(users)}`
  await Promise.all([admin.end(), app.end()])
})

async function signedIn() {
  const browser = new Browser()
  const response = await browser.request(auth, "/sign-in/email", { body: { email: owner.email, password: owner.password } })
  expect(response.status).toBe(200)
  return browser
}

/** Turns TOTP on the way Settings does; returns the browser (its session is new after verifying). */
async function withTwoFactor() {
  const browser = await signedIn()
  const { totpURI } = await json<{ totpURI: string }>(
    await browser.request(auth, "/two-factor/enable", { body: { password: owner.password } }),
  )
  const secret = new URL(totpURI).searchParams.get("secret")!
  expect((await browser.request(auth, "/two-factor/verify-totp", { body: { code: totp(secret) } })).status).toBe(200)
  return browser
}

const age = (interval: string) => admin`update auth.session set created_at = now() - ${interval}::interval where user_id = ${owner.id}`

async function expectNotFresh(response: Response) {
  expect(response.status).toBe(403)
  expect(await json(response)).toMatchObject({ code: "SESSION_NOT_FRESH" })
}

describe("an old session on /api/auth", () => {
  it("can't read the TOTP secret, mint backup codes or turn 2FA off", async () => {
    const browser = await withTwoFactor()
    await age("2 hours")

    await expectNotFresh(await browser.request(auth, "/two-factor/get-totp-uri", { body: { password: owner.password } }))
    await expectNotFresh(await browser.request(auth, "/two-factor/generate-backup-codes", { body: { password: owner.password } }))
    await expectNotFresh(await browser.request(auth, "/two-factor/disable", { body: { password: owner.password } }))
    const [user] = await admin`select two_factor_enabled from auth."user" where id = ${owner.id}`
    expect(user!.two_factor_enabled).toBe(true)

    // A recent one still can.
    await age("1 minute")
    expect((await browser.request(auth, "/two-factor/get-totp-uri", { body: { password: owner.password } })).status).toBe(200)
    expect((await browser.request(auth, "/two-factor/disable", { body: { password: owner.password } })).status).toBe(200)
  })

  it("can't remove a passkey", async () => {
    const browser = await signedIn()
    const device = new SoftAuthenticator("127.0.0.1", BASE)
    const options = await json<{ challenge: string; rp: { id: string } }>(await browser.request(auth, "/passkey/generate-register-options"))
    expect((await browser.request(auth, "/passkey/verify-registration", { body: { response: device.register(options) } })).status).toBe(200)
    const [row] = await admin`select id from auth.passkey where user_id = ${owner.id}`

    await age("2 hours")
    await expectNotFresh(await browser.request(auth, "/passkey/delete-passkey", { body: { id: row!.id } }))
    expect(await admin`select id from auth.passkey where id = ${row!.id}`).toHaveLength(1)

    await age("1 minute")
    expect((await browser.request(auth, "/passkey/delete-passkey", { body: { id: row!.id } })).status).toBe(200)
  })

  it("can't change the password", async () => {
    const browser = await signedIn()
    await age("2 hours")
    await expectNotFresh(
      await browser.request(auth, "/change-password", {
        body: { currentPassword: owner.password, newPassword: "another long passphrase", revokeOtherSessions: true },
      }),
    )
  })

  it("still answers 401 without any session", async () => {
    const response = await new Browser().request(auth, "/passkey/delete-passkey", { body: { id: "x" } })
    expect(response.status).toBe(401)
  })
})
