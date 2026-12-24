"use client"

import { useEffect } from "react"

const INVALID = '[aria-invalid="true"]'
/** What wears the red border when the field itself doesn't. */
const FRAME = "[data-slot=input-group]"
const SWINGS = ["0px", "-5px", "4px", "-3px", "1px", "0px"].map((x) => ({ translate: `${x} 0` }))

function shake(field: Element) {
  const el = field.closest<HTMLElement>(FRAME) ?? (field as HTMLElement)
  if (el.offsetParent === null || el.getAnimations().some((a) => a.id === "field-shake")) return
  el.animate(SWINGS, { id: "field-shake", duration: 300, easing: "ease-out" })
}

/**
 * A field that is refused shakes its head, once per try: any field that turns
 * `aria-invalid` after a click, Enter or a submit, and one still invalid when
 * its form has been sent again (a second wrong password changes nothing on
 * screen, so it would look as if nothing had happened). Errors that come and go
 * while you type stay still, and so does everything with reduced motion.
 *
 * One listener for the whole app, mounted in the root layout next to ListMotion.
 */
export function FieldShake() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")
    /** Did the last thing the user did ask for an answer (true), or were they typing? */
    let asked = false
    /** Forms sent and not answered yet. */
    const sent = new Set<HTMLFormElement>()

    const answer = (form: HTMLFormElement) => {
      if (sent.delete(form) && form.isConnected && !reduced.matches) form.querySelectorAll(INVALID).forEach(shake)
    }
    const waiting = (form: HTMLFormElement) => [...form.elements].some((el) => el.matches("[type=submit]:disabled"))

    const onType = (e: Event) => {
      asked = false
      const form = (e.target as Partial<HTMLInputElement> | null)?.form
      if (form) sent.delete(form)
    }
    const onAsk = (e: Event) => {
      if (!(e instanceof KeyboardEvent) || e.key === "Enter") asked = true
    }
    const onSubmit = (e: Event) => {
      asked = true
      const form = e.target as HTMLFormElement
      sent.add(form)
      // Checked on the spot: answered by the next frame. Otherwise the button
      // is busy, and coming back to life is the answer (below).
      requestAnimationFrame(() => requestAnimationFrame(() => !waiting(form) && answer(form)))
    }

    const observer = new MutationObserver((records) => {
      for (const { target, attributeName, oldValue } of records) {
        if (attributeName === "aria-invalid") {
          if (asked && !reduced.matches && oldValue !== "true" && (target as Element).matches(INVALID)) shake(target as Element)
        } else if (sent.size > 0 && target instanceof HTMLButtonElement && target.form && !waiting(target.form)) answer(target.form)
      }
    })

    const capture = { capture: true, passive: true }
    document.addEventListener("input", onType, capture)
    document.addEventListener("change", onType, capture)
    document.addEventListener("click", onAsk, capture)
    document.addEventListener("keydown", onAsk, capture)
    document.addEventListener("submit", onSubmit, capture)
    observer.observe(document.body, { attributes: true, attributeOldValue: true, attributeFilter: ["aria-invalid", "disabled"], subtree: true })
    return () => {
      document.removeEventListener("input", onType, capture)
      document.removeEventListener("change", onType, capture)
      document.removeEventListener("click", onAsk, capture)
      document.removeEventListener("keydown", onAsk, capture)
      document.removeEventListener("submit", onSubmit, capture)
      observer.disconnect()
    }
  }, [])

  return null
}
