"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import { XIcon } from "@/components/icons"

/** Is this dialog open, for the how-many-th time, and may it keep its content while closing: see useDialogBody. */
export const DialogOpenContext = React.createContext({ open: true, visit: 0, keep: true })

/** The value of the above for a dialog that is `open`, and `forget`, to call once it has closed. */
export function useDialogOpenState(open: boolean) {
  const [state, setState] = React.useState({ open, visit: 0, keep: true })
  if (state.open !== open) setState({ open, visit: state.visit + (open ? 1 : 0), keep: open || state.keep })
  const forget = React.useCallback(() => setState((s) => ({ ...s, keep: false })), [])
  // Left the page (Next hides it, still mounted): nothing is on screen to finish
  // closing, so nothing may stay behind either, least of all an API token.
  React.useLayoutEffect(() => forget, [forget])
  return [state, forget] as const
}

/**
 * A dialog's content while it closes: what it last showed. Most dialogs here
 * are open while their item is set, so closing emptied them, and the panel
 * shrank to a sliver instead of leaving. Opening again always starts fresh,
 * even when the last one is still on its way out. Once closed it is forgotten:
 * a dialog may have shown a secret.
 */
export function useDialogBody(children: React.ReactNode) {
  const { open, visit, keep } = React.useContext(DialogOpenContext)
  const [last, setLast] = React.useState<React.ReactNode>(null)
  if (open && last !== children) setLast(children)
  if (!open && !keep && last !== null) setLast(null)
  return <React.Fragment key={visit}>{open || !keep ? children : last}</React.Fragment>
}

function Dialog({ open, defaultOpen = false, onOpenChange, onOpenChangeComplete, ...props }: DialogPrimitive.Root.Props) {
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen)
  // Next keeps the page you left mounted but hidden (<Activity>), state and
  // all, so a dialog left open came back open on your next visit. Hiding
  // runs layout-effect cleanups, so close it then. (A controlled dialog's
  // owner closes it with useCloseOnHide.)
  React.useLayoutEffect(() => () => setInnerOpen(false), [])
  const [state, forget] = useDialogOpenState(open ?? innerOpen)
  return (
    <DialogOpenContext.Provider value={state}>
      <DialogPrimitive.Root
        data-slot="dialog"
        open={open ?? innerOpen}
        onOpenChange={(next, details) => {
          setInnerOpen(next)
          onOpenChange?.(next, details)
        }}
        onOpenChangeComplete={(next) => {
          if (!next) forget()
          onOpenChangeComplete?.(next)
        }}
        {...props}
      />
    </DialogOpenContext.Provider>
  )
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={cn(
        "motion-backdrop fixed inset-0 isolate z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs",
        className
      )}
      {...props}
    />
  )
}

/**
 * Phones (under 640px): a bottom sheet with a grab handle, scrolling inside
 * when it runs taller than the screen. From 640px: a centred panel.
 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  sheet = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  /** false: stay a centred panel on phones too (the search palette, which sits up top). */
  sheet?: boolean
}) {
  const dismiss = React.useRef<HTMLButtonElement>(null)
  const focusedBefore = React.useRef<HTMLElement | null>(null)
  const body = useDialogBody(children)
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "motion-dialog fixed top-1/2 left-1/2 z-50 grid w-full grid-cols-1 max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 [&.glass]:ring-0 outline-none sm:max-w-sm",
          sheet && "sheet max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[92svh] max-sm:max-w-full max-sm:translate-y-0 max-sm:overflow-y-auto max-sm:overscroll-contain max-sm:rounded-b-none max-sm:pt-0 max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))]",
          className
        )}
        finalFocus={() => returnFocusTo(focusedBefore.current)}
        {...props}
      >
        <RememberFocus targetRef={focusedBefore} />
        {sheet && (
          <>
            <SheetHandle onDismiss={() => dismiss.current?.click()} />
            <DialogPrimitive.Close ref={dismiss} hidden tabIndex={-1} aria-hidden />
          </>
        )}
        {body}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-1 right-1 size-11 sm:top-2 sm:right-2 sm:size-7"
                size="icon-sm"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

/**
 * The last few elements that had the focus, newest last. Base UI returns the
 * focus on close to the element focused when the popup mounted, but a field
 * with autoFocus inside (the capture sheet's) has taken the focus by then; that
 * field is gone on close, so the focus fell to <body> instead of going back
 * where it was. RememberFocus picks the newest one outside the popup instead.
 */
const recentFocus: HTMLElement[] = []
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (e) => {
      if (!(e.target instanceof HTMLElement)) return
      recentFocus.push(e.target)
      if (recentFocus.length > 5) recentFocus.shift()
    },
    true,
  )
  // A click on empty page drops the focus to <body>: nothing to go back to then.
  document.addEventListener("focusout", (e) => {
    if (e.relatedTarget === null) setTimeout(() => document.activeElement === document.body && (recentFocus.length = 0))
  })
}

/** Notes, as the dialog opens, where to send the focus back to on close. */
function RememberFocus({ targetRef }: { targetRef: React.RefObject<HTMLElement | null> }) {
  const marker = React.useRef<HTMLSpanElement>(null)
  React.useLayoutEffect(() => {
    const popup = marker.current?.closest("[data-slot=dialog-content]")
    targetRef.current = recentFocus.findLast((el) => el.isConnected && el !== document.body && !popup?.contains(el)) ?? null
  }, [targetRef])
  return <span ref={marker} hidden />
}

/** finalFocus: back to that element; Base UI's default (true) if it's gone; nowhere (false) if the focus already moved on outside any dialog. */
function returnFocusTo(before: HTMLElement | null): HTMLElement | boolean {
  const active = document.activeElement
  if (active && active !== document.body && !active.closest("[data-slot=dialog-content]")) return false
  return before?.isConnected ? before : true
}

/** How far down a sheet must be let go to close: by its handle, or by its content. */
const CLOSE_BY_HANDLE = 80
const CLOSE_BY_CONTENT = 120
/** px per ms: a flick closes from any distance. */
const FLICK = 0.5

/**
 * One drag of a sheet. The sheet follows the finger (--sheet-drag, never above
 * its resting place) and the backdrop clears with it. Let go past the limit or
 * with a flick, it closes from where it is at about the finger's speed;
 * otherwise it settles back. The motion is CSS (.sheet in globals.css).
 */
function startSheetDrag(sheet: HTMLElement, y: number, limit: number, onDismiss: () => void) {
  const backdrop = sheet.parentElement?.querySelector<HTMLElement>("[data-slot=dialog-overlay]")
  const height = sheet.offsetHeight
  // The last tenth of a second gives the speed: a slow drag that ends still isn't a flick.
  let trail = [{ y, t: performance.now() }]
  let dy = 0
  sheet.dataset.dragging = ""
  if (backdrop) backdrop.dataset.dragging = ""

  function release() {
    delete sheet.dataset.dragging
    delete backdrop?.dataset.dragging
  }
  function settle() {
    sheet.style.removeProperty("--sheet-drag")
    sheet.style.removeProperty("--sheet-exit")
    backdrop?.style.removeProperty("--backdrop-fade")
  }

  return {
    move(next: number) {
      dy = Math.max(0, next - y)
      const now = performance.now()
      trail = [...trail.filter((p) => now - p.t < 100), { y: next, t: now }]
      sheet.style.setProperty("--sheet-drag", `${dy}px`)
      backdrop?.style.setProperty("--backdrop-fade", String(1 - Math.min(1, dy / height)))
    },
    end(cancelled = false) {
      const first = trail[0]!
      const last = trail.at(-1)!
      const still = performance.now() - last.t > 100
      const speed = still ? 0 : (last.y - first.y) / Math.max(1, last.t - first.t)
      release()
      if (cancelled || !(dy > limit || (speed > FLICK && dy > 8))) return settle()
      const ms = Math.round(Math.min(260, Math.max(140, (height - dy) / Math.max(speed, 1.2))))
      sheet.style.setProperty("--sheet-exit", `${ms}ms`)
      onDismiss()
      // Closing ignores --sheet-drag (its end state is off screen). If the owner
      // kept the sheet open instead, this lets it settle back.
      setTimeout(() => !sheet.hasAttribute("data-ending-style") && settle(), 60)
    },
  }
}

/**
 * May a downward pull that starts here move the sheet? Not from a field, nor
 * from anything with its own drag (it says so with touch-action), nor while
 * something under the finger is scrolled down: then the pull scrolls.
 */
function canPullSheet(target: Element, sheet: HTMLElement) {
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el.matches("input, textarea, select, [contenteditable=true], canvas, video")) return false
    const style = getComputedStyle(el)
    if (!/^(auto|manipulation)$/.test(style.touchAction)) return false
    if (el.scrollTop > 0 && /auto|scroll/.test(style.overflowY)) return false
    if (el === sheet) return true
  }
  return false
}

/**
 * The grab handle on phones; its hit area reaches 44px tall. The sheet can also
 * be pulled down by its content when that is scrolled to the top.
 */
function SheetHandle({ onDismiss }: { onDismiss: () => void }) {
  const handle = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<ReturnType<typeof startSheetDrag> | null>(null)
  const dismiss = React.useRef(onDismiss)
  React.useEffect(() => {
    dismiss.current = onDismiss
  })

  React.useEffect(() => {
    const sheet = handle.current?.closest<HTMLElement>("[data-slot=dialog-content]")
    if (!sheet) return
    let from: { x: number; y: number } | null = null
    let pulling: ReturnType<typeof startSheetDrag> | null = null

    function onStart(e: TouchEvent) {
      const touch = e.touches[0]!
      const isSheet = window.matchMedia("(width < 40rem)").matches
      from =
        isSheet && e.touches.length === 1 && e.target instanceof Element && canPullSheet(e.target, sheet!)
          ? { x: touch.clientX, y: touch.clientY }
          : null
    }
    function onMove(e: TouchEvent) {
      const touch = e.touches[0]!
      if (pulling) {
        e.preventDefault()
        pulling.move(touch.clientY)
        return
      }
      if (!from) return
      const dx = touch.clientX - from.x
      const dy = touch.clientY - from.y
      if (dx === 0 && dy === 0) return
      // The first move decides: once the browser starts scrolling it can't be taken back.
      if (dy <= Math.abs(dx) || !e.cancelable) {
        from = null
        return
      }
      e.preventDefault()
      pulling = startSheetDrag(sheet!, touch.clientY, CLOSE_BY_CONTENT, () => dismiss.current())
    }
    function onEnd(e: TouchEvent) {
      from = null
      pulling?.end(e.type === "touchcancel")
      pulling = null
    }
    sheet.addEventListener("touchstart", onStart, { passive: true })
    sheet.addEventListener("touchmove", onMove, { passive: false })
    sheet.addEventListener("touchend", onEnd)
    sheet.addEventListener("touchcancel", onEnd)
    return () => {
      sheet.removeEventListener("touchstart", onStart)
      sheet.removeEventListener("touchmove", onMove)
      sheet.removeEventListener("touchend", onEnd)
      sheet.removeEventListener("touchcancel", onEnd)
    }
  }, [])

  return (
    <div
      ref={handle}
      aria-hidden
      data-slot="sheet-handle"
      className="group/handle relative -mb-2 flex touch-none justify-center pt-2 pb-1 sm:hidden after:absolute after:inset-x-0 after:-top-1 after:-bottom-5"
      onPointerDown={(e) => {
        const sheet = e.currentTarget.closest<HTMLElement>("[data-slot=dialog-content]")
        if (!sheet || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = startSheetDrag(sheet, e.clientY, CLOSE_BY_HANDLE, onDismiss)
      }}
      onPointerMove={(e) => drag.current?.move(e.clientY)}
      onPointerUp={() => {
        drag.current?.end()
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current?.end(true)
        drag.current = null
      }}
    >
      <span className="h-1.5 w-10 rounded-full bg-muted-foreground/35 transition group-active/handle:scale-x-110 group-active/handle:bg-muted-foreground/60" />
    </div>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2 pr-10 sm:pr-6", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 max-sm:-mb-[calc(1rem+env(safe-area-inset-bottom))] max-sm:rounded-b-none max-sm:pb-[calc(1rem+env(safe-area-inset-bottom))] max-sm:*:h-11 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "text-card-title",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  SheetHandle,
}
