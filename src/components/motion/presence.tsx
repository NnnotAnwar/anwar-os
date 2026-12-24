"use client"

import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react"
import { cn } from "@/lib/utils"

type Phase = "starting" | "open" | "ending" | "gone"

/**
 * Keeps something mounted until its closing animation is over, marking it with
 * the attributes Base UI puts on its popups: data-starting-style for the first
 * frame, data-ending-style while it leaves. The CSS decides what moves, so
 * reopening half-way turns round from where it is.
 */
function usePresence(open: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<Phase>(open ? "open" : "gone")
  if (open && phase === "gone") setPhase("starting")
  if (open && phase === "ending") setPhase("open")
  if (!open && (phase === "open" || phase === "starting")) setPhase("ending")

  useLayoutEffect(() => {
    if (phase !== "starting") return
    // Flush the starting style, so the change to "open" has something to move from.
    ref.current?.getBoundingClientRect()
    const frame = requestAnimationFrame(() => setPhase((p) => (p === "starting" ? "open" : p)))
    return () => cancelAnimationFrame(frame)
  }, [phase])

  useEffect(() => {
    if (phase !== "ending") return
    let cancelled = false
    const el = ref.current
    const frame = requestAnimationFrame(() => {
      // Its own transitions only: a spinner inside never ends.
      const running = el?.getAnimations().map((a) => a.finished) ?? []
      void Promise.allSettled(running).then(() => {
        if (!cancelled) setPhase((p) => (p === "ending" ? "gone" : p))
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
    }
  }, [phase])

  return {
    ref,
    mounted: phase !== "gone",
    ending: phase === "ending",
    attributes: {
      "data-starting-style": phase === "starting" ? "" : undefined,
      "data-ending-style": phase === "ending" ? "" : undefined,
    },
  }
}

/** The children as they last were while open: what leaves shouldn't change on its way out. */
export function useLast(open: boolean, children: ReactNode) {
  const [last, setLast] = useState(children)
  if (open && last !== children) setLast(children)
  return open ? children : last
}

/**
 * A block that comes and goes with `open`. Give it one of the overlay classes
 * from globals.css ("motion-rise" for floating bars).
 */
export function Presence({ open, className, children, ...props }: Omit<ComponentProps<"div">, "ref"> & { open: boolean }) {
  const { ref, mounted, ending, attributes } = usePresence(open)
  const shown = useLast(open, children)
  if (!mounted) return null
  return (
    <div {...props} ref={ref} inert={ending} className={className} {...attributes}>
      {shown}
    </div>
  )
}

/** A panel that unfolds under its button and folds back. The button keeps aria-expanded. */
export function Collapse({ open, className, children, ...props }: Omit<ComponentProps<"div">, "ref"> & { open: boolean }) {
  const { ref, mounted, ending, attributes } = usePresence(open)
  const shown = useLast(open, children)
  const [moving, setMoving] = useState(false)
  if (!mounted) return null
  return (
    <div
      {...props}
      ref={ref}
      inert={ending}
      data-moving={moving ? "" : undefined}
      onTransitionStart={(e) => e.target === e.currentTarget && setMoving(true)}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === "grid-template-rows" && setMoving(false)}
      onTransitionCancel={(e) => e.target === e.currentTarget && setMoving(false)}
      className="collapse-panel"
      {...attributes}
    >
      <div className={cn("min-w-0", className)}>{shown}</div>
    </div>
  )
}
