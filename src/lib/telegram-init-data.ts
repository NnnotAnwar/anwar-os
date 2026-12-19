import { createHmac, timingSafeEqual } from "node:crypto"

/**
 * Verifies a Telegram Mini App's `initData` (Telegram.WebApp.initData), the
 * signed query string Telegram hands the page it opens. Pure (no Next, no
 * database) so it's unit-tested: src/lib/telegram-init-data.test.ts.
 *
 * https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
 *   data_check_string = every field except `hash`, sorted by key, "key=value",
 *                       joined with "\n"
 *   secret_key        = HMAC_SHA256(key "WebAppData", message bot_token)
 *   hash              = hex(HMAC_SHA256(key secret_key, message data_check_string))
 *
 * Only a bot's token can produce the hash, so a valid one proves Telegram
 * signed this data for that bot. On top of that the user must be that bot's
 * owner, and `auth_date` must be recent: initData doesn't expire by itself and
 * stays the same for the whole time the Mini App is open.
 */

/** A bot whose Mini App may sign the owner in. */
export type TelegramBot = {
  /** For logs and the default landing page: "osbot" or "expenses". */
  name: string
  token: string
  /** The owner's Telegram user id, as a decimal string. */
  ownerId: string
}

export type InitDataVerdict =
  | {
      ok: true
      bot: TelegramBot
      userId: string
      /** `start_param` (the link's `startapp`), signed with the rest; null if none. */
      startParam: string | null
      authDate: number
      /** The signature itself: a one-time key for replay checks. */
      hash: string
    }
  | { ok: false; reason: "no_bots" | "malformed" | "bad_hash" | "stale" | "not_owner" }

/** How old initData may be (Telegram signs it when the Mini App opens). */
export const INIT_DATA_MAX_AGE_SECONDS = 5 * 60
/** Clock skew tolerated for an auth_date slightly in the future. */
const FUTURE_SKEW_SECONDS = 60
/** Real initData is about 1 KB; anything far bigger isn't Telegram's. */
const MAX_INIT_DATA_LENGTH = 8 * 1024

function hmac(key: string | Buffer, message: string): Buffer {
  return createHmac("sha256", key).update(message).digest()
}

/** The data_check_string and the received hash, or null when it can't be one. */
export function parseInitData(initData: string): { dataCheckString: string; hash: string; fields: Map<string, string> } | null {
  if (!initData || initData.length > MAX_INIT_DATA_LENGTH) return null
  const params = new URLSearchParams(initData)
  const fields = new Map<string, string>()
  for (const [key, value] of params) {
    // A repeated key is never Telegram's; refuse rather than guess which counts.
    if (fields.has(key)) return null
    fields.set(key, value)
  }
  const hash = fields.get("hash")
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null
  fields.delete("hash")
  const dataCheckString = [...fields.keys()]
    .sort()
    .map((key) => `${key}=${fields.get(key)}`)
    .join("\n")
  return { dataCheckString, hash, fields }
}

/** hex(HMAC_SHA256(HMAC_SHA256("WebAppData", token), dataCheckString)). Exported for tests. */
export function signInitData(dataCheckString: string, botToken: string): string {
  return hmac(hmac("WebAppData", botToken), dataCheckString).toString("hex")
}

export function verifyInitData(
  initData: string,
  bots: TelegramBot[],
  { now = Date.now(), maxAgeSeconds = INIT_DATA_MAX_AGE_SECONDS }: { now?: number; maxAgeSeconds?: number } = {},
): InitDataVerdict {
  const usable = bots.filter((b) => b.token && /^\d+$/.test(b.ownerId))
  if (usable.length === 0) return { ok: false, reason: "no_bots" }

  const parsed = parseInitData(initData)
  if (!parsed) return { ok: false, reason: "malformed" }

  const received = Buffer.from(parsed.hash, "hex")
  // Every configured bot is tried, without stopping early, so the time taken
  // doesn't say which one matched.
  let bot: TelegramBot | null = null
  for (const candidate of usable) {
    const expected = Buffer.from(signInitData(parsed.dataCheckString, candidate.token), "hex")
    if (timingSafeEqual(expected, received) && !bot) bot = candidate
  }
  if (!bot) return { ok: false, reason: "bad_hash" }

  const authDate = Number(parsed.fields.get("auth_date"))
  if (!Number.isInteger(authDate) || authDate <= 0) return { ok: false, reason: "malformed" }
  const nowSeconds = Math.floor(now / 1000)
  if (nowSeconds - authDate > maxAgeSeconds || authDate - nowSeconds > FUTURE_SKEW_SECONDS) {
    return { ok: false, reason: "stale" }
  }

  let userId: string | null = null
  try {
    const user = JSON.parse(parsed.fields.get("user") ?? "null") as { id?: unknown } | null
    if (user && (typeof user.id === "number" || typeof user.id === "string") && /^\d+$/.test(String(user.id))) {
      userId = String(user.id)
    }
  } catch {
    return { ok: false, reason: "malformed" }
  }
  if (!userId) return { ok: false, reason: "malformed" }
  if (userId !== bot.ownerId) return { ok: false, reason: "not_owner" }

  return { ok: true, bot, userId, startParam: parsed.fields.get("start_param") || null, authDate, hash: parsed.hash }
}

/**
 * The bots configured on this server: osbot (OSBOT_TOKEN, OSBOT_OWNER_CHAT_ID)
 * and the expense bot (BOT_EXPENSES_TOKEN, BOT_EXPENSES_OWNER_ID, which for a
 * private chat is the same number as OSBOT_OWNER_CHAT_ID and defaults to it).
 */
export function telegramBotsFromEnv(env: Record<string, string | undefined>): TelegramBot[] {
  const bots: TelegramBot[] = []
  const osbotOwner = env.OSBOT_OWNER_CHAT_ID?.trim() ?? ""
  if (env.OSBOT_TOKEN && osbotOwner) bots.push({ name: "osbot", token: env.OSBOT_TOKEN, ownerId: osbotOwner })
  const expensesOwner = env.BOT_EXPENSES_OWNER_ID?.trim() || osbotOwner
  if (env.BOT_EXPENSES_TOKEN && expensesOwner) {
    bots.push({ name: "expenses", token: env.BOT_EXPENSES_TOKEN, ownerId: expensesOwner })
  }
  return bots
}
