import "server-only"
import { asViewer } from "@/core/auth"
import type { Tx } from "@/db"
import { osbotSettings } from "@/db/schema"
import { telegramBotsFromEnv } from "@/lib/telegram-init-data"

// Settings → Telegram → "Sign in from Telegram": the switch the sign-in
// endpoint (src/lib/telegram-sign-in.ts) reads. Off by default.

export type TelegramSignInSettings = {
  enabled: boolean
  /** Bots whose Mini App can sign in on this server ("osbot", "expenses"). */
  bots: string[]
}

export async function readTelegramSignIn(tx: Tx): Promise<boolean> {
  const [row] = await tx.select({ on: osbotSettings.telegramSignIn }).from(osbotSettings)
  return row?.on ?? false
}

export async function telegramSignInSettings(): Promise<TelegramSignInSettings> {
  return {
    enabled: await asViewer(readTelegramSignIn),
    bots: telegramBotsFromEnv(process.env).map((b) => b.name),
  }
}

export async function saveTelegramSignIn(enabled: boolean): Promise<boolean> {
  await asViewer((tx) =>
    tx
      .insert(osbotSettings)
      .values({ telegramSignIn: enabled })
      .onConflictDoUpdate({ target: osbotSettings.ownerId, set: { telegramSignIn: enabled } }),
  )
  return enabled
}
