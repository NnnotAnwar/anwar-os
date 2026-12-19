"use client"

import { useEffect } from "react"
import { forceColorScheme } from "@/components/theme/theme-provider"
import { THEME_COLORS } from "@/lib/theme"
import { useWebApp } from "./web-app"

/**
 * Inside Telegram: tells it the page is ready, opens it to full height, keeps
 * swipes for scrolling (not for closing), and follows Telegram's light/dark
 * scheme with the app's own two themes (the header and bottom bar take the
 * app's background colour, so the frame matches). Outside Telegram it does
 * nothing. Rendered once, by the Mini App layout.
 */
export function TelegramSetup() {
  const app = useWebApp()

  useEffect(() => {
    if (!app) return
    app.ready()
    app.expand()
    if (app.isVersionAtLeast("7.7")) app.disableVerticalSwipes?.()

    const follow = () => {
      const scheme = app.colorScheme === "dark" ? "dark" : "light"
      forceColorScheme(scheme)
      const color = THEME_COLORS[scheme]
      try {
        if (app.isVersionAtLeast("6.1")) {
          app.setHeaderColor(color)
          app.setBackgroundColor(color)
        }
        if (app.isVersionAtLeast("7.10")) app.setBottomBarColor?.(color)
      } catch {
        // An older client without these: Telegram keeps its own colours.
      }
    }
    follow()
    app.onEvent("themeChanged", follow)
    return () => {
      app.offEvent("themeChanged", follow)
      forceColorScheme(null)
    }
  }, [app])

  return null
}
