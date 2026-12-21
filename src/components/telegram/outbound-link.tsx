"use client"

import type { ComponentProps } from "react"
import { getWebApp, haptic } from "./web-app"

const TELEGRAM_LINK = /^https:\/\/t\.me\//i

/**
 * Opens a web page outside the Mini App: inside Telegram a t.me link opens in
 * Telegram itself (a chat, a profile), anything else in its browser; elsewhere
 * a new tab.
 */
export function openOutside(url: string) {
  const app = getWebApp()
  if (!app) {
    window.open(url, "_blank", "noopener,noreferrer")
    return
  }
  if (TELEGRAM_LINK.test(url) && app.openTelegramLink && app.isVersionAtLeast("6.1")) app.openTelegramLink(url)
  else app.openLink(url)
}

/**
 * A link to another site (a map, a shop, a booking page) from a Mini App
 * screen. Inside Telegram a plain link would replace the Mini App, so it goes
 * through Telegram.WebApp.openLink; in a browser it's an ordinary new-tab link.
 * tel: and mailto: links stay plain anchors (the system handles them).
 */
export function OutboundLink({ href, onClick, ...props }: Omit<ComponentProps<"a">, "href" | "target" | "rel"> & { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented) return
        const app = getWebApp()
        if (!app || !/^https?:\/\//i.test(href)) return
        event.preventDefault()
        haptic("light")
        openOutside(href)
      }}
      {...props}
    />
  )
}
