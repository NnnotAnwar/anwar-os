"use server"

import { refresh } from "next/cache"
import { z } from "zod"
import { requireViewer } from "@/core/auth"
import { isSessionFresh } from "@/core/api-tokens/server"
import { briefSettingsInput, saveBriefSettings, type BriefSettings } from "./brief"
import { saveTelegramSignIn } from "./telegram-sign-in"

export type Result<T = void> = { ok: true; value: T } | { ok: false; error: string }

/** Settings → Telegram: the morning brief on/off and its time. Only the owner has osbot. */
export async function updateBriefSettings(input: unknown): Promise<Result<BriefSettings>> {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") return { ok: false, error: "Only the owner has osbot." }
  const parsed = briefSettingsInput.safeParse(input)
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the time." }
  try {
    const value = await saveBriefSettings(parsed.data)
    refresh()
    return { ok: true, value }
  } catch (error) {
    console.error("brief settings failed", error)
    return { ok: false, error: "The setting wasn't saved. Try again." }
  }
}

/**
 * Settings → Telegram: "Sign in from Telegram" (the Mini Apps). Turning it on
 * adds a way in, so like adding a passkey it needs a recent sign-in; turning
 * it off never does.
 */
export async function updateTelegramSignIn(input: unknown): Promise<Result<boolean> & { reauth?: boolean }> {
  const viewer = await requireViewer()
  if (viewer.role !== "owner") return { ok: false, error: "Only the owner has the Telegram bots." }
  const parsed = z.object({ enabled: z.boolean() }).safeParse(input)
  if (!parsed.success) return { ok: false, error: "Something went wrong. Try again." }
  if (parsed.data.enabled && !(await isSessionFresh())) {
    return { ok: false, reauth: true, error: "Sign in again to turn this on." }
  }
  try {
    const value = await saveTelegramSignIn(parsed.data.enabled)
    refresh()
    return { ok: true, value }
  } catch (error) {
    console.error("telegram sign-in setting failed", error)
    return { ok: false, error: "The setting wasn't saved. Try again." }
  }
}
