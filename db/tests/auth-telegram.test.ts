// "Sign in from Telegram" (src/lib/telegram-sign-in.ts) through the real Better
// Auth configuration: off until the owner's switch is on, owner only, one use
// per initData, a normal session for the site owner, and a partitioned cookie
// when the Mini App runs in Telegram Web's iframe.
import { randomBytes } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { signInitData, type TelegramBot } from "../../src/lib/telegram-init-data"
import { Browser, json, openDatabases, testAuth } from "./support/auth-harness"

const { admin, app, db } = openDatabases()
const run = randomBytes(4).toString("hex")

// Fake token, assembled so it never looks like a real one to secret scanners.
const TOKEN = [`${9000000 + (parseInt(run, 16) % 999999)}`, `AAfake-test-bot-${run}`].join(":")
const OWNER_TG = "4242424242"
const bots: TelegramBot[] = [{ name: "expenses", token: TOKEN, ownerId: OWNER_TG }]
const auth = testAuth(db, { telegramBots: bots })

let owner = ""
let createdOwner = false
let previousSwitch: boolean | null = null
let sessionsBefore = new Set<string>()

function initData(fields: Record<string, string>) {
  const data = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: `q-${randomBytes(6).toString("hex")}`, ...fields }
  const check = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k as keyof typeof data]}`)
    .join("\n")
  const params = new URLSearchParams(data)
  params.set("hash", signInitData(check, TOKEN))
  return params.toString()
}

const ownerData = (extra: Record<string, string> = {}) => initData({ user: JSON.stringify({ id: Number(OWNER_TG), first_name: "A" }), ...extra })

async function setSwitch(on: boolean) {
  await admin`
    insert into osbot_settings (owner_id, telegram_sign_in) values (${owner}, ${on})
    on conflict (owner_id) do update set telegram_sign_in = ${on}`
}

beforeAll(async () => {
  const [row] = await admin`select app.site_owner_id() as id`
  if (row?.id) {
    owner = row.id
  } else {
    owner = `test-tg-owner-${run}`
    createdOwner = true
    await admin`
      insert into auth."user" (id, name, email, email_verified, role)
      values (${owner}, 'Owner', ${`${owner}@test.local`}, true, 'owner')`
  }
  const [settings] = await admin`select telegram_sign_in from osbot_settings where owner_id = ${owner}`
  previousSwitch = settings ? Boolean(settings.telegram_sign_in) : null
  sessionsBefore = new Set((await admin`select id from auth.session where user_id = ${owner}`).map((r) => r.id as string))
})

afterAll(async () => {
  const sessions = (await admin`select id from auth.session where user_id = ${owner}`).map((r) => r.id as string)
  const created = sessions.filter((id) => !sessionsBefore.has(id))
  if (created.length) await admin`delete from auth.session where id in ${admin(created)}`
  if (previousSwitch === null) await admin`delete from osbot_settings where owner_id = ${owner}`
  else await setSwitch(previousSwitch)
  await admin`delete from auth.rate_limit where key like 'tg-init-data:%' and window_start > now() - interval '1 hour'`
  if (createdOwner) await admin`delete from auth."user" where id = ${owner}`
  await Promise.all([admin.end(), app.end()])
})

describe("POST /telegram/sign-in", () => {
  it("is refused while the owner's switch is off", async () => {
    await setSwitch(false)
    const response = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: ownerData() } })
    expect(response.status).toBe(403)
    expect(await json(response)).toMatchObject({ code: "disabled" })
  })

  it("refuses strangers and forged data before saying anything about the switch", async () => {
    const stranger = initData({ user: JSON.stringify({ id: 999, first_name: "Eve" }) })
    const refused = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: stranger } })
    expect(refused.status).toBe(403)
    expect(await json(refused)).toMatchObject({ code: "not_owner" })

    const forged = ownerData().replace(/hash=[0-9a-f]+/, `hash=${"0".repeat(64)}`)
    const bad = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: forged } })
    expect(bad.status).toBe(401)
    expect(await json(bad)).toMatchObject({ code: "invalid" })
  })

  it("signs the owner in once per initData and lands on the start page", async () => {
    await setSwitch(true)
    const data = ownerData({ start_param: "budget" })
    const browser = new Browser()
    const response = await browser.request(auth, "/telegram/sign-in", { body: { initData: data } })
    expect(response.status).toBe(200)
    expect(await json(response)).toMatchObject({ redirect: "/tg/budget" })
    expect(browser.has("session_token")).toBe(true)

    const session = await json<{ user: { id: string } } | null>(await browser.request(auth, "/get-session"))
    expect(session?.user.id).toBe(owner)

    const again = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: data } })
    expect(again.status).toBe(401)
    expect(await json(again)).toMatchObject({ code: "used" })
  })

  it("keeps an explicit Mini App page, and ignores anything else", async () => {
    await setSwitch(true)
    const kept = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: ownerData(), next: "/tg/today/habits" } })
    expect(await json(kept)).toMatchObject({ redirect: "/tg/today/habits" })
    const outside = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: ownerData(), next: "https://evil.example/tg/budget" } })
    expect(await json(outside)).toMatchObject({ redirect: "/tg/budget" })
  })

  it("sets a partitioned SameSite=None cookie inside Telegram Web's iframe only", async () => {
    await setSwitch(true)
    const framed = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: ownerData(), framed: true } })
    const framedCookie = framed.headers.getSetCookie().find((c) => c.includes("session_token"))!
    expect(framedCookie).toMatch(/SameSite=None/i)
    expect(framedCookie).toMatch(/Partitioned/i)
    expect(framedCookie).toMatch(/Secure/i)

    const top = await new Browser().request(auth, "/telegram/sign-in", { body: { initData: ownerData() } })
    const topCookie = top.headers.getSetCookie().find((c) => c.includes("session_token"))!
    expect(topCookie).toMatch(/SameSite=Lax/i)
    expect(topCookie).not.toMatch(/Partitioned/i)
  })

  it("never counts as a recent sign-in: no new passkey, no Google link", async () => {
    await setSwitch(true)
    const browser = new Browser()
    const response = await browser.request(auth, "/telegram/sign-in", { body: { initData: ownerData() } })
    expect(response.status).toBe(200)

    const passkey = await browser.request(auth, "/passkey/generate-register-options")
    expect(passkey.status).toBe(403)
    expect(await json(passkey)).toMatchObject({ code: "SESSION_NOT_FRESH" })

    const link = await browser.request(auth, "/link-social", { body: { provider: "google", callbackURL: "/app/settings" } })
    expect(link.status).toBe(403)
    expect(await json(link)).toMatchObject({ code: "SESSION_NOT_FRESH" })

    // Still an ordinary, working session for the Mini Apps.
    const session = await json<{ user: { id: string } } | null>(await browser.request(auth, "/get-session"))
    expect(session?.user.id).toBe(owner)
  })
})
