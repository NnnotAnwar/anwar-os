"use client"

import { Fragment, type ReactNode } from "react"
import { useRouter } from "next/navigation"

/**
 * Starts its children over on every visit that comes from a link or a push.
 * With cacheComponents, Next keeps a page you left alive (hidden, state and
 * all), so "New note" opened the note made on the previous visit. Back and
 * forward still bring the page back as it was.
 */
export function FreshEachVisit({ children }: { children: ReactNode }) {
  const { bfcacheId } = useRouter()
  return <Fragment key={bfcacheId}>{children}</Fragment>
}
