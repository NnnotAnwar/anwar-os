"use client"

import { useSyncExternalStore } from "react"

/**
 * A typed slice of Telegram.WebApp (https://core.telegram.org/bots/webapps),
 * the object telegram-web-app.js defines. The script is loaded only by the
 * Mini App layout (src/app/tg/layout.tsx); everywhere else, and in a normal
 * browser on /tg, `useWebApp()` is null and nothing Telegram-specific happens.
 */

type Inset = { top: number; bottom: number; left: number; right: number }

export type BottomButton = {
  text: string
  isVisible: boolean
  isActive: boolean
  isProgressVisible: boolean
  setParams(params: {
    text?: string
    color?: string
    text_color?: string
    is_active?: boolean
    is_visible?: boolean
    has_shine_effect?: boolean
  }): BottomButton
  show(): BottomButton
  hide(): BottomButton
  enable(): BottomButton
  disable(): BottomButton
  showProgress(leaveActive?: boolean): BottomButton
  hideProgress(): BottomButton
  onClick(callback: () => void): BottomButton
  offClick(callback: () => void): BottomButton
}

export type TelegramWebApp = {
  initData: string
  initDataUnsafe: { start_param?: string; user?: { id: number; first_name?: string } }
  version: string
  /** "unknown" outside Telegram (the script also loads in a normal browser). */
  platform: string
  colorScheme: "light" | "dark"
  themeParams: Record<string, string | undefined>
  isExpanded: boolean
  safeAreaInset?: Inset
  contentSafeAreaInset?: Inset
  BackButton: {
    isVisible: boolean
    show(): void
    hide(): void
    onClick(callback: () => void): void
    offClick(callback: () => void): void
  }
  MainButton: BottomButton
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void
    notificationOccurred(type: "error" | "success" | "warning"): void
    selectionChanged(): void
  }
  isVersionAtLeast(version: string): boolean
  ready(): void
  expand(): void
  close(): void
  setHeaderColor(color: string): void
  setBackgroundColor(color: string): void
  setBottomBarColor?(color: string): void
  disableVerticalSwipes?(): void
  openLink(url: string, options?: { try_instant_view?: boolean }): void
  /** A t.me link, opened inside Telegram itself (6.1+). */
  openTelegramLink?(url: string): void
  showConfirm(message: string, callback: (ok: boolean) => void): void
  onEvent(event: string, handler: () => void): void
  offEvent(event: string, handler: () => void): void
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp }
  }
}

/** Telegram.WebApp when this page runs inside Telegram, else null. */
export function getWebApp(): TelegramWebApp | null {
  if (typeof window === "undefined") return null
  const app = window.Telegram?.WebApp
  if (!app || !app.platform || app.platform === "unknown") return null
  return app
}

// The script tag is in the server HTML, so it normally ran before hydration.
// If it's still loading (slow network), listen for it.
function subscribe(onChange: () => void) {
  if (getWebApp() || typeof window === "undefined") return () => {}
  window.addEventListener("load", onChange)
  const timer = window.setInterval(() => {
    if (window.Telegram?.WebApp) {
      window.clearInterval(timer)
      onChange()
    }
  }, 100)
  const stop = window.setTimeout(() => window.clearInterval(timer), 10_000)
  return () => {
    window.removeEventListener("load", onChange)
    window.clearInterval(timer)
    window.clearTimeout(stop)
  }
}

/** Telegram.WebApp inside Telegram; null on the server, in a browser, and until the script ran. */
export function useWebApp(): TelegramWebApp | null {
  return useSyncExternalStore(subscribe, getWebApp, () => null)
}

/** A light tap on supported clients; nothing elsewhere. */
export function haptic(kind: "success" | "error" | "warning" | "select" | "light" | "medium") {
  const feedback = getWebApp()?.HapticFeedback
  if (!feedback) return
  try {
    if (kind === "select") feedback.selectionChanged()
    else if (kind === "light" || kind === "medium") feedback.impactOccurred(kind)
    else feedback.notificationOccurred(kind)
  } catch {
    // Older clients: no haptics.
  }
}

/** Telegram's own confirm sheet inside Telegram, the browser's elsewhere. */
export function confirmAction(message: string): Promise<boolean> {
  const app = getWebApp()
  if (app && app.isVersionAtLeast("6.2")) {
    return new Promise((resolve) => app.showConfirm(message, (ok) => resolve(Boolean(ok))))
  }
  return Promise.resolve(window.confirm(message))
}
