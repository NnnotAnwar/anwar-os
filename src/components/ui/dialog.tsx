"use client"

import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import { XIcon } from "@/components/icons"

function Dialog({ open, defaultOpen = false, onOpenChange, ...props }: DialogPrimitive.Root.Props) {
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen)
  // Next keeps the page you left mounted but hidden (<Activity>), state and
  // all, so a dialog left open came back open on your next visit. Hiding
  // runs layout-effect cleanups, so close it then. (A controlled dialog's
  // owner closes it with useCloseOnHide.)
  React.useLayoutEffect(() => () => setInnerOpen(false), [])
  return (
    <DialogPrimitive.Root
      data-slot="dialog"
      open={open ?? innerOpen}
      onOpenChange={(next, details) => {
        setInnerOpen(next)
        onOpenChange?.(next, details)
      }}
      {...props}
    />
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
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 supports-backdrop-filter:backdrop-blur-xs data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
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
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full grid-cols-1 max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 [&.glass]:ring-0 outline-none sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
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
        {children}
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

/**
 * The grab handle on phones. Dragging it down moves the sheet with the finger;
 * past 80 px (or a quick flick) it closes, otherwise it springs back. Its hit
 * area reaches 44px tall.
 */
function SheetHandle({ onDismiss }: { onDismiss: () => void }) {
  const [start, setStart] = React.useState<{ y: number; t: number } | null>(null)

  function sheetOf(el: HTMLElement) {
    return el.closest<HTMLElement>("[data-slot=dialog-content]")
  }

  function springBack(sheet: HTMLElement | null) {
    if (!sheet) return
    sheet.style.transition = "transform 200ms var(--ease-out)"
    sheet.style.transform = ""
    setTimeout(() => (sheet.style.transition = ""), 220)
  }

  return (
    <div
      aria-hidden
      data-slot="sheet-handle"
      className="relative -mb-2 flex touch-none justify-center pt-2 pb-1 sm:hidden after:absolute after:inset-x-0 after:-top-1 after:-bottom-5"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setStart({ y: e.clientY, t: e.timeStamp })
      }}
      onPointerMove={(e) => {
        if (!start) return
        const sheet = sheetOf(e.currentTarget)
        if (sheet) sheet.style.transform = `translateY(${Math.max(0, e.clientY - start.y)}px)`
      }}
      onPointerUp={(e) => {
        if (!start) return
        const dy = e.clientY - start.y
        const velocity = dy / Math.max(1, e.timeStamp - start.t)
        setStart(null)
        if (dy > 80 || velocity > 0.6) onDismiss()
        else springBack(sheetOf(e.currentTarget))
      }}
      onPointerCancel={(e) => {
        setStart(null)
        springBack(sheetOf(e.currentTarget))
      }}
    >
      <span className="h-1.5 w-10 rounded-full bg-muted-foreground/35" />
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
