"use client"

import { useEffect } from "react"
import { planList, type Spot } from "./list-plan"

// The tokens in globals.css ("Motion"), for the Web Animations API.
const EASE_OUT = "cubic-bezier(0.2, 0.8, 0.2, 1)"
const EASE_SHEET = "cubic-bezier(0.32, 0.72, 0, 1)"
const EXIT = 140
const ENTER = 240
const MOVE = 320
const STAGGER = 28
/** Rows past these arrive with the last of them: the list is never slower for being long. */
const CASCADE = 8

const LIST = ".motion-list"
const BLOCK = ".arrive"

type Row = HTMLElement

/** Where every list's rows last stood. One runtime per page, so one map. */
const spots = new Map<HTMLElement, Map<Row, Spot>>()
const dropped = new WeakSet<HTMLElement>()
let runChange: ((list: HTMLElement) => void) | null = null

/**
 * For lists you can drag: call it as the finger lets go, before the new order
 * is set. Rows then settle from where they are on screen (the dragged one from
 * under the finger) instead of jumping to their slots.
 */
export function settleRows(list: HTMLElement | null) {
  const known = list && spots.get(list)
  if (!known) return
  for (const [row, spot] of known) {
    const at = new DOMMatrixReadOnly(getComputedStyle(row).transform)
    known.set(row, { ...spot, top: spot.top + at.m42, left: spot.left + at.m41 })
  }
  dropped.add(list)
  // Dropped where it was picked up: nothing changes in the DOM, so nudge it here.
  requestAnimationFrame(() => dropped.has(list) && list.isConnected && runChange?.(list))
}

/**
 * Motion for every list marked `motion-list`, server-rendered or not: rows
 * arrive one after another when a page brings the list, a new row fades in
 * while the others make room, a removed one fades where it was and the rest
 * close up, and re-ordered rows slide to their new places. A block marked
 * `arrive` fades up as it streams in. Nothing animates on the first load, on
 * coming back to a page Next kept alive, or with reduced motion.
 *
 * One observer for the whole app, mounted in the root layout. It runs after
 * React's changes and before the browser paints them.
 */
export function ListMotion() {
  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)")

    // Offsets, not rects: they ignore scrolling and a row's own running transform.
    const measure = (list: HTMLElement) => {
      const now = new Map<Row, Spot>()
      if (list.offsetHeight === 0 && list.offsetWidth === 0) return now
      for (const row of list.children) {
        if (row instanceof HTMLElement && row.offsetHeight > 0) now.set(row, { top: row.offsetTop, left: row.offsetLeft, width: row.offsetWidth })
      }
      return now
    }
    // Rows also move when they, or the window, change size: remember that quietly.
    const sizes = new ResizeObserver((entries) => {
      for (const { target } of entries) if (target instanceof HTMLElement && spots.has(target)) spots.set(target, measure(target))
    })
    const track = (list: HTMLElement) => {
      const now = measure(list)
      spots.set(list, now)
      sizes.observe(list)
      return now
    }
    const forget = (list: HTMLElement) => {
      spots.delete(list)
      sizes.unobserve(list)
    }

    const arrive = (el: HTMLElement, from: number, delay = 0) =>
      el.animate([{ opacity: from, transform: "translateY(8px)" }, {}], { duration: ENTER, delay, easing: EASE_OUT, fill: "backwards" })

    const change = (list: HTMLElement) => {
      const before = spots.get(list)!
      dropped.delete(list)
      const now = track(list)
      if (reduced.matches || now.size + before.size === 0 || list.offsetParent === null) return
      const plan = planList(before, now)
      plan.enters.forEach((row, i) =>
        row.animate([{ opacity: 0, transform: "translateY(8px)" }, {}], { duration: ENTER, delay: i * STAGGER, easing: EASE_OUT, fill: "backwards" }),
      )
      for (const { row, dx, dy } of plan.moves) {
        // Interrupted on its way: carry on from where it is on screen.
        const held = new DOMMatrixReadOnly(getComputedStyle(row).transform)
        row.animate([{ transform: `translate(${dx + held.m41}px, ${dy + held.m42}px)` }, {}], { duration: MOVE, easing: EASE_SHEET })
      }
      for (const row of plan.leaves) fadeGhost(list, row, before.get(row)!)
    }

    runChange = change

    const observer = new MutationObserver((records) => {
      const changed = new Set<HTMLElement>()
      const fresh = new Set<HTMLElement>()
      for (const { target, addedNodes } of records) {
        if (target instanceof HTMLElement && spots.has(target)) changed.add(target)
        for (const node of addedNodes) {
          if (!(node instanceof HTMLElement) || !node.isConnected) continue
          if (node.matches(BLOCK)) fresh.add(node)
          if (node.matches(LIST) && !spots.has(node)) fresh.add(node)
          for (const el of node.querySelectorAll<HTMLElement>(`${LIST}, ${BLOCK}`)) if (!spots.has(el)) fresh.add(el)
        }
      }
      // Rows start faint, never blank: an empty card for even a moment reads as
      // a flash. While a page transition fades the whole screen in they only
      // slide, or they would fade twice. (undefined: the browser can't tell.)
      const fading = (document as { activeViewTransition?: object | null }).activeViewTransition
      const faint = fading === undefined ? 0.5 : fading ? 1 : 0.3
      for (const list of spots.keys()) if (!list.isConnected) forget(list)
      for (const list of changed) if (list.isConnected) change(list)
      for (const el of fresh) {
        const rows = el.matches(LIST) ? [...track(el).keys()] : []
        if (reduced.matches || el.offsetParent === null) continue
        // A list inside an arriving list comes with its row.
        const around = el.parentElement?.closest<HTMLElement>(`${LIST}, ${BLOCK}`)
        if (around && (fresh.has(around) || changed.has(around))) continue
        if (el.matches(BLOCK)) {
          arrive(el, 0)
          // Its illustration lands a beat later (empty states).
          el.querySelector("[data-arrive-pop]")?.animate([{ opacity: 0, transform: "scale(0.7)" }, { transform: "scale(1.06)", offset: 0.7 }, {}], {
            duration: 420,
            delay: 80,
            easing: EASE_OUT,
            fill: "backwards",
          })
        }
        else rows.slice(0, CASCADE * 3).forEach((row, i) => arrive(row, faint, Math.min(i, CASCADE) * STAGGER))
      }
    })

    document.querySelectorAll<HTMLElement>(LIST).forEach(track)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer.disconnect()
      sizes.disconnect()
      spots.clear()
      runChange = null
    }
  }, [])

  return null
}

/**
 * React has already taken the row out, so a copy of it fades where it stood.
 * It lives outside React's tree, is invisible to assistive tech and takes no taps.
 */
function fadeGhost(list: HTMLElement, row: Row, spot: Spot) {
  // Inside a dialog the copy would sit behind it (or be moved by its transform): the rest just close up.
  if (list.closest("[data-slot=dialog-content]")) return
  // Offsets count from the positioned ancestor, which is the list itself or something around it.
  const anchor = list.offsetParent instanceof HTMLElement && getComputedStyle(list).position === "static" ? list.offsetParent : list
  const box = anchor.getBoundingClientRect()
  const ghost = row.cloneNode(true) as HTMLElement
  ghost.removeAttribute("id")
  ghost.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"))
  ghost.setAttribute("aria-hidden", "true")
  ghost.inert = true
  Object.assign(ghost.style, {
    position: "fixed",
    zIndex: "20",
    margin: "0",
    top: `${box.top + anchor.clientTop + spot.top - anchor.scrollTop}px`,
    left: `${box.left + anchor.clientLeft + spot.left - anchor.scrollLeft}px`,
    width: `${spot.width ?? list.clientWidth}px`,
    listStyle: "none",
    pointerEvents: "none",
    color: getComputedStyle(list).color,
  })
  document.body.append(ghost)
  const remove = () => ghost.remove()
  ghost
    .animate([{}, { opacity: 0, transform: "scale(0.97)" }], { duration: EXIT, easing: "ease-in", fill: "forwards" })
    .finished.then(remove, remove)
}
