"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect } from "react"
import { ChevronLeft } from "@/components/icons"
import { useWebApp } from "./web-app"

/**
 * For Mini App pages below a section (editing one transaction…). Inside
 * Telegram it shows Telegram's own back button in the header, wired to the
 * router; in a browser it's a small "Back" link to `fallbackHref`. Section
 * pages (the segmented nav) don't render it: there Telegram shows "Close".
 */
export function BackButton({ fallbackHref, label = "Back" }: { fallbackHref: string; label?: string }) {
  const app = useWebApp()
  const router = useRouter()

  useEffect(() => {
    if (!app || !app.isVersionAtLeast("6.1")) return
    const back = () => {
      if (window.history.length > 1) router.back()
      else router.replace(fallbackHref)
    }
    app.BackButton.onClick(back)
    app.BackButton.show()
    return () => {
      app.BackButton.offClick(back)
      app.BackButton.hide()
    }
  }, [app, router, fallbackHref])

  if (app) return null
  return (
    <Link
      href={fallbackHref}
      className="text-small -ml-1 inline-flex h-11 items-center gap-1 self-start rounded-lg px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ChevronLeft className="size-4" aria-hidden />
      {label}
    </Link>
  )
}
