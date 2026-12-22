"use client"

import { useLayoutEffect, useRef } from "react"

/**
 * Closes a transient dialog, sheet or menu when its page is hidden. With
 * cacheComponents, Next keeps the page you left alive (inside <Activity>),
 * state and all, so an editor left open came back open on your next visit.
 * Hiding runs layout-effect cleanups, so `close` runs then (and on unmount).
 *
 * `close` should only reset state: it runs while another page is being
 * shown, so it must not navigate (no router.replace to tidy the URL).
 */
export function useCloseOnHide(open: boolean, close: () => void) {
  const latest = useRef({ open, close })
  useLayoutEffect(() => {
    latest.current = { open, close }
  })
  useLayoutEffect(
    () => () => {
      if (latest.current.open) latest.current.close()
    },
    [],
  )
}
