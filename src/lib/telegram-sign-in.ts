import type { BetterAuthPlugin } from "better-auth"
import { APIError, createAuthEndpoint } from "better-auth/api"
import { setSessionCookie } from "better-auth/cookies"
import { sql } from "drizzle-orm"
import type { PostgresJsDatabase } from "drizzle-orm/postgres-js"
import { z } from "zod"
import type * as schema from "@/db/schema"
import { consumeRateLimit } from "@/lib/rate-limit"
import { INIT_DATA_MAX_AGE_SECONDS, verifyInitData, type TelegramBot } from "@/lib/telegram-init-data"
import { miniAppLanding } from "@/lib/telegram-mini-app"

/**
 * "Sign in from Telegram": POST /api/auth/telegram/sign-in, called by /tg (the
 * Mini Apps' entry page) with Telegram.WebApp.initData. A Better Auth plugin,
 * so the session it creates is an ordinary Better Auth session (same table,
 * cookie, expiry and sign-out) and the endpoint sits behind Better Auth's
 * origin check and rate limiter.
 *
 * Checks, in order:
 *   1. a bot is configured (OSBOT_TOKEN / BOT_EXPENSES_TOKEN + the owner's id);
 *   2. initData's hash, made with one of those bots' tokens (constant-time);
 *   3. auth_date at most 5 minutes old;
 *   4. the Telegram user is that bot's owner;
 *   5. the owner switched it on (Settings → Telegram; osbot_settings.telegram_sign_in);
 *   6. this initData hasn't signed in before (one use, atomically).
 * Then a session for the site owner (app.site_owner_id()).
 *
 * Trade-off (said in Settings too): the Telegram account becomes the factor.
 * There is no passkey or 2FA step, by design; anyone who controls the owner's
 * Telegram account can sign in here while the switch is on. Such a session is
 * never "recent" (createdAt is backdated past freshAge), so it can't add a
 * passkey or Google, create an API token or remove a sign-in method.
 *
 * Inside Telegram Web the page is a cross-site iframe, where a normal
 * SameSite=Lax cookie is never sent. There (`framed`) the session cookie is
 * SameSite=None and Partitioned (CHIPS): it lives only in the jar keyed to the
 * Telegram Web top-level site, so no other site can make a browser send it.
 * Browsers that block all third-party cookies (Safari) can't keep it; the
 * phone and desktop apps (top-level webviews) get the normal cookie.
 *
 * No secret, initData or hash is ever logged; failures log only their reason.
 */

export const TELEGRAM_SIGN_IN_PATH = "/telegram/sign-in"

type Db = PostgresJsDatabase<typeof schema>

export type TelegramSignInOptions = {
  db: Db
  bots: () => TelegramBot[]
  now?: () => number
}

const body = z.object({
  initData: z.string().min(1).max(8192),
  next: z.string().max(200).optional(),
  /** The page URL's ?startapp=… (unsigned); the signed start_param wins. */
  startapp: z.string().max(64).optional(),
  /** The page runs in an iframe (Telegram Web). */
  framed: z.boolean().optional(),
})

export type TelegramSignInError = "not_configured" | "invalid" | "expired" | "not_owner" | "disabled" | "used" | "no_owner"

function refuse(code: TelegramSignInError, message: string, status: "UNAUTHORIZED" | "FORBIDDEN" | "BAD_REQUEST" = "UNAUTHORIZED") {
  return new APIError(status, { code, message })
}

/** The owner's user id and whether they turned Telegram sign-in on. */
async function ownerAndSwitch(db: Db): Promise<{ ownerId: string | null; enabled: boolean }> {
  const [owner] = await db.execute<{ id: string | null }>(sql`select app.site_owner_id() as id`)
  const ownerId = owner?.id ?? null
  if (!ownerId) return { ownerId: null, enabled: false }
  // osbot_settings is under RLS: read it as the owner, like everything else.
  const enabled = await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${ownerId}, true)`)
    const [row] = await tx.execute<{ on: boolean }>(sql`select telegram_sign_in as on from public.osbot_settings limit 1`)
    return row?.on === true
  })
  return { ownerId, enabled }
}

export function telegramSignIn({ db, bots, now = Date.now }: TelegramSignInOptions) {
  return {
    id: "telegram-mini-app",
    endpoints: {
      telegramSignIn: createAuthEndpoint(TELEGRAM_SIGN_IN_PATH, { method: "POST", body }, async (ctx) => {
        const configured = bots()
        if (configured.length === 0) throw refuse("not_configured", "Telegram sign-in isn't set up on this server.", "FORBIDDEN")

        const verdict = verifyInitData(ctx.body.initData, configured, { now: now() })
        if (!verdict.ok) {
          console.warn(`telegram sign-in refused (${verdict.reason})`)
          if (verdict.reason === "stale") throw refuse("expired", "This Telegram session is too old. Close the Mini App and open it again.")
          if (verdict.reason === "not_owner") throw refuse("not_owner", "This Mini App is private.", "FORBIDDEN")
          throw refuse("invalid", "Telegram's sign-in data didn't check out.")
        }

        const { ownerId, enabled } = await ownerAndSwitch(db)
        if (!ownerId) throw refuse("no_owner", "There is no owner account yet.", "FORBIDDEN")
        if (!enabled) {
          console.warn("telegram sign-in refused (switched off)")
          throw refuse("disabled", "Sign in from Telegram is off. Turn it on in Settings → Telegram.", "FORBIDDEN")
        }

        // One sign-in per initData: the counter row is created atomically, so
        // a second request with the same hash (a replay, or a double tap) gets
        // count 2 and is refused. The window outlives the 5-minute age limit.
        const once = await consumeRateLimit(db, `tg-init-data:${verdict.hash}`, {
          window: INIT_DATA_MAX_AGE_SECONDS * 2,
          max: 1,
        })
        if (!once.allowed) {
          console.warn("telegram sign-in refused (initData already used)")
          throw refuse("used", "This sign-in was already used. Close the Mini App and open it again.")
        }

        const user = await ctx.context.internalAdapter.findUserById(ownerId)
        if (!user) throw refuse("no_owner", "There is no owner account yet.", "FORBIDDEN")
        // The session starts already past the "recent sign-in" age: Telegram
        // gets the owner into the Mini Apps, but adding a passkey, linking
        // Google, minting API tokens or removing a sign-in method still needs
        // a real sign-in (password + 2FA, or a passkey).
        const notFresh = new Date(now() - ctx.context.sessionConfig.freshAge * 1000)
        const session = await ctx.context.internalAdapter.createSession(user.id, false, { createdAt: notFresh }, true)
        await setSessionCookie(
          ctx,
          { session, user },
          false,
          ctx.body.framed ? { sameSite: "none", secure: true, partitioned: true } : undefined,
        )
        console.info(`telegram sign-in: owner signed in from ${verdict.bot.name}'s Mini App`)

        return ctx.json({
          ok: true,
          redirect: miniAppLanding({ next: ctx.body.next, startParam: verdict.startParam ?? ctx.body.startapp, bot: verdict.bot.name }),
        })
      }),
    },
    rateLimit: [
      // Per client address. Every call counts; a real open needs one.
      { pathMatcher: (path: string) => path === TELEGRAM_SIGN_IN_PATH, window: 60, max: 5 },
    ],
  } satisfies BetterAuthPlugin
}
