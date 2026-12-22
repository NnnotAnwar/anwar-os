"use client"

import Link from "next/link"
import { useEffect, useRef, useState } from "react"
import { getWebApp, haptic } from "@/components/telegram/web-app"

/** Set just before leaving for the Mini App; seen again soon after = the cookie didn't stick. */
const JUST_SIGNED_IN = "aos-tg-signed-in"
const COOKIE_CHECK_MS = 60_000

type State =
  | { kind: "waiting" }
  | { kind: "outside" }
  | { kind: "error"; message: string }
  | { kind: "no-cookie" }

export function SignInWaiting() {
  return <p className="text-sm text-muted-foreground">Signing you in…</p>
}

/**
 * Signs in with Telegram's initData, once, then leaves for the Mini App. A
 * normal browser has no initData: it gets a link to the usual sign-in instead.
 */
export function TelegramSignIn({ next, startapp }: { next?: string; startapp?: string }) {
  const [state, setState] = useState<State>({ kind: "waiting" })
  const started = useRef(false)

  useEffect(() => {
    async function signIn() {
      const app = getWebApp()
      if (!app) {
        setState({ kind: "outside" })
        return
      }
      if (!app.initData) {
        // Telegram sends no signed data to Mini Apps opened from a reply-keyboard button.
        setState({
          kind: "error",
          message: "Telegram didn't send sign-in data from this button. Open the Mini App from the bot's menu button or its Open button instead.",
        })
        return
      }
      if (started.current) return
      started.current = true

      const before = Number(sessionStorage.getItem(JUST_SIGNED_IN) ?? 0)
      if (before && Date.now() - before < COOKIE_CHECK_MS) {
        sessionStorage.removeItem(JUST_SIGNED_IN)
        setState({ kind: "no-cookie" })
        return
      }

      try {
        const response = await fetch("/api/auth/telegram/sign-in", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ initData: app.initData, next, startapp, framed: window.self !== window.top }),
        })
        const data = (await response.json().catch(() => null)) as { redirect?: string; message?: string } | null
        if (response.ok && data?.redirect) {
          sessionStorage.setItem(JUST_SIGNED_IN, String(Date.now()))
          window.location.replace(data.redirect)
          return
        }
        haptic("error")
        const message =
          response.status === 429
            ? "Too many tries. Wait a minute, then open the Mini App again."
            : (data?.message ?? "Couldn't sign you in. Close the Mini App and open it again.")
        setState({ kind: "error", message })
      } catch {
        haptic("error")
        setState({ kind: "error", message: "No connection. Check your network and open the Mini App again." })
      }
    }

    // Telegram's script is in the page; if it hasn't run yet, wait for it.
    if (document.readyState === "complete") void signIn()
    else window.addEventListener("load", () => void signIn(), { once: true })
  }, [next, startapp])

  switch (state.kind) {
    case "waiting":
      return <SignInWaiting />
    case "outside":
      return (
        <div className="grid gap-3">
          <h1 className="font-display text-xl font-bold tracking-[-0.02em]">Open this from Telegram</h1>
          <p className="text-sm text-muted-foreground">
            This page is the Mini App of anwar.os&apos;s Telegram bots. In a browser, sign in as usual.
          </p>
          <Link href="/login?next=/app" className="text-small inline-flex h-11 items-center justify-self-center rounded-lg px-2 text-text-accent underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
            Sign in to anwar.os
          </Link>
        </div>
      )
    case "no-cookie":
      return (
        <div className="grid gap-3">
          <h1 className="font-display text-xl font-bold tracking-[-0.02em]">Signed in, but it didn&apos;t stick</h1>
          <p className="text-sm text-muted-foreground">
            This browser blocks the cookie the Mini App needs inside Telegram Web (Safari does). Open it in the Telegram
            app on your phone or computer instead.
          </p>
        </div>
      )
    case "error":
      return (
        <div className="grid gap-3" role="alert">
          <h1 className="font-display text-xl font-bold tracking-[-0.02em]">Couldn&apos;t sign you in</h1>
          <p className="text-sm text-muted-foreground">{state.message}</p>
        </div>
      )
  }
}
