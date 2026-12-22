"use client"

import { startTransition, useEffect } from "react"
import { useRouter } from "next/navigation"

/** Let a run of Back presses end (and the browser put the scroll back) before asking the server. */
const SETTLE_MS = 300

/**
 * Back and Forward show Next's cached render of the page (on purpose: the page
 * appears at once, at its old scroll position), so a list could still show a row
 * deleted on the page you came back from, or a count from before an edit, until
 * a reload. Coming back by a link is fresh already. After a back/forward
 * navigation this re-renders the page's server parts in place, the same as
 * router.refresh() after an action: client state and scroll stay, only the data
 * changes. Not offline: a refresh that can't reach the server makes Next load
 * the whole page instead.
 */
export function RefreshOnBack() {
  const router = useRouter()

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onPopState = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        if (navigator.onLine) startTransition(() => router.refresh())
      }, SETTLE_MS)
    }
    window.addEventListener("popstate", onPopState)
    return () => {
      clearTimeout(timer)
      window.removeEventListener("popstate", onPopState)
    }
  }, [router])

  return null
}
