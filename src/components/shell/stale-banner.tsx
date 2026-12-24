"use client"

import { useSyncExternalStore } from "react"
import { Refresh } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { isStale, subscribeStale } from "@/lib/stale-page"

/**
 * "anwar.os was updated" with Reload, once a save fails because the page is
 * older than the server. Nothing can be saved from it any more, so it stays in
 * view while scrolling, and it doesn't reload by itself: a typed text may
 * still have to be copied.
 */
export function StaleBanner() {
  const stale = useSyncExternalStore(subscribeStale, isStale, () => false)
  if (!stale) return null
  return (
    <div
      role="status"
      data-stale-banner
      className="arrive glass sticky top-[calc(4rem+env(safe-area-inset-top))] z-20 mb-4 flex min-h-11 items-center gap-2.5 rounded-xl px-3 py-2 md:top-3 md:mb-6"
    >
      <p className="text-meta min-w-0 flex-1">anwar.os was updated. Reload to save changes.</p>
      <Button size="lg" className="max-md:h-11" onClick={() => location.reload()}>
        <Refresh />
        Reload
      </Button>
    </div>
  )
}
