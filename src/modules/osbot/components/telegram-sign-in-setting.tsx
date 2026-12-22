"use client"

import { useState, useTransition } from "react"
import { toast } from "sonner"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { confirmIdentity } from "@/core/auth-actions"
import { reportFailure, safeAction } from "@/lib/optimistic"
import type { TelegramSignInSettings } from "../telegram-sign-in"
import { updateTelegramSignIn } from "../server-actions"

const botLabels: Record<string, string> = { osbot: "osbot (Today)", expenses: "the expense bot (Budget)" }

/**
 * Settings → Telegram: "Sign in from Telegram", the switch behind the Mini
 * Apps (/tg/today in osbot, /tg/budget in the expense bot). Off by default.
 * Turning it on needs a recent sign-in (`fresh`), like adding a passkey.
 */
export function TelegramSignInSetting({
  settings,
  fresh,
  siteUrl,
}: {
  settings: TelegramSignInSettings
  fresh: boolean
  siteUrl: string
}) {
  const [enabled, setEnabled] = useState(settings.enabled)
  const [reauth, setReauth] = useState(false)
  const [pending, start] = useTransition()
  const configured = settings.bots.length > 0
  const locked = !fresh || reauth

  function save(on: boolean) {
    setEnabled(on)
    start(async () => {
      const result = await safeAction(() => updateTelegramSignIn({ enabled: on }))
      if (!result.ok) {
        setEnabled(!on)
        if ("reauth" in result && result.reauth) setReauth(true)
        toast.error(result.error)
        return
      }
      toast.success(on ? "Sign in from Telegram on" : "Sign in from Telegram off")
    })
  }

  return (
    <div className="grid gap-3">
      <h3 className="text-body-strong">Mini Apps</h3>
      <Toggle
        checked={enabled}
        disabled={pending || (!enabled && (!configured || locked))}
        onChange={save}
        label="Sign in from Telegram"
        description="Your Telegram account becomes the way in: opening a bot's Mini App signs you in without a passkey or 2FA code. Only from your own Telegram account."
      />
      <p className="text-caption text-muted-foreground">
        {configured
          ? `Mini Apps on this server: ${settings.bots.map((b) => botLabels[b] ?? b).join(" and ")}. In BotFather, set the Mini App URL to ${siteUrl.replace(/\/+$/, "")}/tg?startapp=today (osbot) or …?startapp=budget (expense bot).`
          : "Needs OSBOT_TOKEN or BOT_EXPENSES_TOKEN (and the owner's Telegram id) on the web service. See docs/DEPLOY.md, “Telegram Mini Apps”."}
      </p>
      {!enabled && configured && locked && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/60 p-3">
          <p className="min-w-0 flex-1 text-meta text-muted-foreground">To turn this on, confirm it&apos;s you first.</p>
          <Button size="lg" className="h-11 md:h-9" onClick={() => start(async () => void reportFailure(await safeAction(confirmIdentity)))} disabled={pending}>
            Confirm it&apos;s you
          </Button>
        </div>
      )}
    </div>
  )
}
