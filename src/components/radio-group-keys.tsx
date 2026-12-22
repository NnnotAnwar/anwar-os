"use client"

import { useEffect } from "react"
import { radioKeyTarget } from "@/lib/radio-keys"

/** How long a keyboard pick keeps the focus on its radio against autoFocus elsewhere. */
const HOLD_MS = 600

/**
 * Arrow keys, Home and End for every `<button role="radio">` group on the page
 * (segmented controls, star ratings): focus moves to the next choice and picks
 * it, as in a native radio group. One listener instead of one per control, so
 * new groups get it too. Mounted once by the app shell and the public site.
 */
export function RadioGroupKeys() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const radio = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[role=radio]") : null
      // Native radio inputs already do this.
      if (!radio || radio instanceof HTMLInputElement) return
      const group = radio.closest("[role=radiogroup]")
      if (!group) return
      const radios = [...group.querySelectorAll<HTMLElement>("[role=radio]")].filter(
        (r) =>
          r.closest("[role=radiogroup]") === group &&
          !r.matches(":disabled, [aria-disabled=true]") &&
          r.getClientRects().length > 0,
      )
      const to = radioKeyTarget(e.key, radios.indexOf(radio), radios.length)
      if (to === null) return
      e.preventDefault()
      const next = radios[to]!
      next.focus()
      if (next.getAttribute("aria-checked") !== "true") next.click()
      // A pick can move the focus on (Books & films' kind remounts its lookup
      // field with autoFocus): fine for a tap, but arrowing on through the group
      // needs it to stay here. The re-render may land a frame or more later, so
      // hold the focus for a moment, until the next key or pointer press.
      hold(next)
    }

    let release: (() => void) | null = null
    function hold(radio: HTMLElement) {
      release?.()
      const until = performance.now() + HOLD_MS
      const onFocusIn = (e: FocusEvent) => {
        if (performance.now() > until) return done()
        if (e.target !== radio && radio.isConnected) radio.focus()
      }
      const timer = window.setTimeout(() => done(), HOLD_MS)
      const done = () => {
        window.clearTimeout(timer)
        document.removeEventListener("focusin", onFocusIn)
        document.removeEventListener("pointerdown", done, true)
        document.removeEventListener("keydown", done, true)
        release = null
      }
      document.addEventListener("focusin", onFocusIn)
      // Any next press is the user's own move (Tab, a click): stop holding.
      document.addEventListener("pointerdown", done, true)
      document.addEventListener("keydown", done, true)
      release = done
      if (document.activeElement !== radio) radio.focus()
    }

    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("keydown", onKey)
      release?.()
    }
  }, [])
  return null
}
