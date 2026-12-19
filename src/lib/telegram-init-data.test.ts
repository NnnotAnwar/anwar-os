import { describe, expect, it } from "vitest"
import { parseInitData, signInitData, telegramBotsFromEnv, verifyInitData, type TelegramBot } from "./telegram-init-data"

// Fake tokens, assembled so they never look like a real one to secret scanners.
const OSBOT_TOKEN = ["1234567", "AAfake-osbot-token"].join(":")
const EXPENSES_TOKEN = `${7654321}:${"AAfake"}-expenses-token`
const OWNER = "424242"

const osbot: TelegramBot = { name: "osbot", token: OSBOT_TOKEN, ownerId: OWNER }
const expenses: TelegramBot = { name: "expenses", token: EXPENSES_TOKEN, ownerId: OWNER }

const NOW = Date.UTC(2026, 11, 19, 12, 0, 0)
const nowSeconds = Math.floor(NOW / 1000)

/** initData as Telegram builds it: fields + hash over the sorted data_check_string. */
function initData(fields: Record<string, string>, token: string): string {
  const dataCheckString = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n")
  const params = new URLSearchParams(fields)
  params.set("hash", signInitData(dataCheckString, token))
  return params.toString()
}

function fields(overrides: Record<string, string> = {}) {
  return {
    auth_date: String(nowSeconds - 10),
    query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
    user: JSON.stringify({ id: Number(OWNER), first_name: "Anwar", language_code: "en" }),
    start_param: "budget",
    signature: "c2lnbmF0dXJl",
    ...overrides,
  }
}

describe("verifyInitData", () => {
  it("accepts the owner's fresh initData signed by a configured bot", () => {
    const verdict = verifyInitData(initData(fields(), EXPENSES_TOKEN), [osbot, expenses], { now: NOW })
    expect(verdict).toMatchObject({ ok: true, userId: OWNER, startParam: "budget", bot: { name: "expenses" } })
  })

  it("tells the bots apart", () => {
    const verdict = verifyInitData(initData(fields({ start_param: "" }), OSBOT_TOKEN), [osbot, expenses], { now: NOW })
    expect(verdict).toMatchObject({ ok: true, bot: { name: "osbot" }, startParam: null })
  })

  it("refuses a wrong hash", () => {
    const good = initData(fields(), OSBOT_TOKEN)
    const hash = new URLSearchParams(good).get("hash")!
    const flipped = good.replace(hash, (hash[0] === "a" ? "b" : "a") + hash.slice(1))
    expect(verifyInitData(flipped, [osbot], { now: NOW })).toEqual({ ok: false, reason: "bad_hash" })
  })

  it("refuses data changed after signing", () => {
    const signed = initData(fields(), OSBOT_TOKEN)
    const tampered = signed.replace("start_param=budget", "start_param=today")
    expect(verifyInitData(tampered, [osbot], { now: NOW })).toEqual({ ok: false, reason: "bad_hash" })
  })

  it("refuses initData signed by a bot that isn't configured", () => {
    const other = `${1111111}:AAfake-someone-elses-bot`
    expect(verifyInitData(initData(fields(), other), [osbot, expenses], { now: NOW })).toEqual({ ok: false, reason: "bad_hash" })
    // The expense bot's data while only osbot is set up.
    expect(verifyInitData(initData(fields(), EXPENSES_TOKEN), [osbot], { now: NOW })).toEqual({ ok: false, reason: "bad_hash" })
  })

  it("refuses stale and future auth dates", () => {
    const stale = initData(fields({ auth_date: String(nowSeconds - 5 * 60 - 1) }), OSBOT_TOKEN)
    expect(verifyInitData(stale, [osbot], { now: NOW })).toEqual({ ok: false, reason: "stale" })
    const future = initData(fields({ auth_date: String(nowSeconds + 120) }), OSBOT_TOKEN)
    expect(verifyInitData(future, [osbot], { now: NOW })).toEqual({ ok: false, reason: "stale" })
    const edge = initData(fields({ auth_date: String(nowSeconds - 5 * 60) }), OSBOT_TOKEN)
    expect(verifyInitData(edge, [osbot], { now: NOW }).ok).toBe(true)
  })

  it("refuses someone other than the owner", () => {
    const stranger = initData(fields({ user: JSON.stringify({ id: 999, first_name: "Eve" }) }), OSBOT_TOKEN)
    expect(verifyInitData(stranger, [osbot], { now: NOW })).toEqual({ ok: false, reason: "not_owner" })
  })

  it("checks the owner of the bot that signed, not of any bot", () => {
    const strangerBot: TelegramBot = { ...expenses, ownerId: "555" }
    const data = initData(fields(), EXPENSES_TOKEN)
    expect(verifyInitData(data, [osbot, strangerBot], { now: NOW })).toEqual({ ok: false, reason: "not_owner" })
  })

  it("refuses malformed input", () => {
    expect(verifyInitData("", [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
    expect(verifyInitData("user=%7B%7D&hash=xyz", [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
    const noUser = initData({ auth_date: String(nowSeconds) }, OSBOT_TOKEN)
    expect(verifyInitData(noUser, [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
    const badJson = initData(fields({ user: "{not json" }), OSBOT_TOKEN)
    expect(verifyInitData(badJson, [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
    const twice = `${initData(fields(), OSBOT_TOKEN)}&auth_date=1`
    expect(verifyInitData(twice, [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
    expect(verifyInitData("a=".padEnd(9000, "x"), [osbot], { now: NOW })).toEqual({ ok: false, reason: "malformed" })
  })

  it("does nothing without a configured bot", () => {
    expect(verifyInitData(initData(fields(), OSBOT_TOKEN), [], { now: NOW })).toEqual({ ok: false, reason: "no_bots" })
    expect(verifyInitData(initData(fields(), OSBOT_TOKEN), [{ ...osbot, ownerId: "" }], { now: NOW })).toEqual({
      ok: false,
      reason: "no_bots",
    })
  })
})

describe("parseInitData", () => {
  it("leaves the hash out of the sorted data_check_string", () => {
    const parsed = parseInitData(initData({ b: "2", a: "1" }, OSBOT_TOKEN))!
    expect(parsed.dataCheckString).toBe("a=1\nb=2")
  })
})

describe("telegramBotsFromEnv", () => {
  it("reads both bots and lets the expense bot share osbot's owner id", () => {
    const bots = telegramBotsFromEnv({ OSBOT_TOKEN, OSBOT_OWNER_CHAT_ID: OWNER, BOT_EXPENSES_TOKEN: EXPENSES_TOKEN })
    expect(bots.map((b) => [b.name, b.ownerId])).toEqual([
      ["osbot", OWNER],
      ["expenses", OWNER],
    ])
  })

  it("uses the expense bot's own owner id when set, and skips unconfigured bots", () => {
    expect(telegramBotsFromEnv({ BOT_EXPENSES_TOKEN: EXPENSES_TOKEN, BOT_EXPENSES_OWNER_ID: "77" })).toEqual([
      { name: "expenses", token: EXPENSES_TOKEN, ownerId: "77" },
    ])
    expect(telegramBotsFromEnv({ OSBOT_TOKEN })).toEqual([])
  })
})
