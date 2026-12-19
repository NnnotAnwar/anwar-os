"use client"

import { useEffect, useRef } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { useWebApp } from "./web-app"

/** --primary / --primary-foreground (globals.css); Telegram takes #RRGGBB only. */
const PRIMARY = "#4f46e5"
const PRIMARY_TEXT = "#ffffff"

/**
 * A screen's primary action. Inside Telegram it is Telegram's MainButton (the
 * wide button at the bottom of the Mini App) and renders nothing here; in a
 * browser it's a full-width button in the page, kept above the home indicator.
 * One per screen: the last one mounted owns the MainButton.
 */
export function MainAction({
  text,
  onClick,
  disabled = false,
  pending = false,
  className,
}: {
  text: string
  onClick: () => void
  disabled?: boolean
  pending?: boolean
  className?: string
}) {
  const app = useWebApp()
  // The latest handler, without re-binding Telegram's listener on every render.
  const handler = useRef(onClick)
  useEffect(() => {
    handler.current = onClick
  }, [onClick])

  useEffect(() => {
    if (!app) return
    const button = app.MainButton
    const click = () => {
      if (!button.isProgressVisible) handler.current()
    }
    button.onClick(click)
    return () => {
      button.offClick(click)
      button.hideProgress()
      button.hide()
    }
  }, [app])

  useEffect(() => {
    if (!app) return
    const button = app.MainButton
    // The app's primary button (--primary in globals.css, both themes), not Telegram's blue.
    button.setParams({ text, color: PRIMARY, text_color: PRIMARY_TEXT, is_visible: true, is_active: !disabled })
    if (pending) button.showProgress(false)
    else button.hideProgress()
  }, [app, text, disabled, pending])

  if (app) return null
  return (
    <div className={cn("sticky bottom-0 z-10 -mx-4 bg-background/80 px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl", className)}>
      <Button type="button" className="h-12 w-full text-base" disabled={disabled || pending} onClick={onClick}>
        {pending ? `${text}…` : text}
      </Button>
    </div>
  )
}
