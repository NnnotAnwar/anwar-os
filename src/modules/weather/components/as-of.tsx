"use client"

import { useEffect, useState } from "react"

/** Older than this, the forecast says when it was fetched (a page saved for offline, an outage). */
const STALE_MS = 60 * 60_000

/**
 * "As of 14:05" under a forecast that's more than an hour old. Decided on the
 * device after it shows (a saved page opened offline is older than the server
 * thought), so it renders nothing on the server.
 */
export function AsOf({ fetchedAt, timeZone, locale }: { fetchedAt: string; timeZone: string; locale: string }) {
  const [label, setLabel] = useState<string | null>(null)
  useEffect(() => {
    const check = () => {
      const at = new Date(fetchedAt)
      if (Date.now() - at.getTime() < STALE_MS) return setLabel(null)
      const sameDay = new Date().toDateString() === at.toDateString()
      const fmt = new Intl.DateTimeFormat(locale, {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        ...(sameDay ? {} : { day: "numeric", month: "short" }),
      })
      setLabel(`As of ${fmt.format(at)}${navigator.onLine ? "" : " · offline"}`)
    }
    check()
    const timer = setInterval(check, 60_000)
    window.addEventListener("online", check)
    window.addEventListener("offline", check)
    return () => {
      clearInterval(timer)
      window.removeEventListener("online", check)
      window.removeEventListener("offline", check)
    }
  }, [fetchedAt, timeZone, locale])
  if (!label) return null
  return <p className="text-caption text-muted-foreground">{label}</p>
}
