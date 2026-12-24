"use client"

import * as React from "react"
import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog"
import { cn } from "@/lib/utils"

import { Button } from "@/components/ui/button"
import { DialogOpenContext, useDialogBody, useDialogOpenState } from "@/components/ui/dialog"
import { Loader2Icon } from "@/components/icons"

/** True while the confirmed action runs: the dialog stays put and shows it. */
const BusyContext = React.createContext(false)

/**
 * `busy`: the confirmed action is running. Escape, a click outside and Cancel
 * can't close the dialog half-way through (the action would carry on with no
 * place left to report an error), and AlertDialogConfirm shows the progress.
 */
function AlertDialog({
  busy = false,
  open,
  defaultOpen = false,
  onOpenChange,
  onOpenChangeComplete,
  ...props
}: AlertDialogPrimitive.Root.Props & { busy?: boolean }) {
  const [innerOpen, setInnerOpen] = React.useState(defaultOpen)
  // Next keeps the page you left mounted but hidden (<Activity>), state and
  // all: a dialog still open there, mid-"Deleting…" before a server redirect,
  // would come back open on Back. Hiding runs effect cleanups, so close it
  // then. (A controlled dialog's owner decides for itself.)
  React.useEffect(() => () => setInnerOpen(false), [])
  const [state, forget] = useDialogOpenState(open ?? innerOpen)
  return (
    <BusyContext.Provider value={busy}>
      <DialogOpenContext.Provider value={state}>
        <AlertDialogPrimitive.Root
          data-slot="alert-dialog"
          open={open ?? innerOpen}
          onOpenChange={(next, details) => {
            if (busy && !next) return details.cancel()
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
    </BusyContext.Provider>
  )
}

function AlertDialogTrigger({ ...props }: AlertDialogPrimitive.Trigger.Props) {
  return (
    <AlertDialogPrimitive.Trigger data-slot="alert-dialog-trigger" {...props} />
  )
}

function AlertDialogPortal({ ...props }: AlertDialogPrimitive.Portal.Props) {
  return (
    <AlertDialogPrimitive.Portal data-slot="alert-dialog-portal" {...props} />
  )
}

function AlertDialogOverlay({
  className,
  ...props
}: AlertDialogPrimitive.Backdrop.Props) {
  return (
    <AlertDialogPrimitive.Backdrop
      data-slot="alert-dialog-overlay"
      className={cn(
        "motion-backdrop fixed inset-0 isolate z-50 bg-black/10 supports-backdrop-filter:backdrop-blur-xs",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogContent({
  className,
  size = "default",
  children,
  ...props
}: AlertDialogPrimitive.Popup.Props & {
  size?: "default" | "sm"
}) {
  const body = useDialogBody(children)
  return (
    <AlertDialogPortal>
      <AlertDialogOverlay />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        data-size={size}
        className={cn(
          "group/alert-dialog-content motion-dialog fixed top-1/2 left-1/2 z-50 grid w-full -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-popover-foreground ring-1 ring-foreground/10 outline-none max-w-[calc(100%-2rem)] data-[size=default]:max-w-sm data-[size=sm]:max-w-xs",
          className
        )}
        {...props}
      >
        {body}
      </AlertDialogPrimitive.Popup>
    </AlertDialogPortal>
  )
}

function AlertDialogHeader({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-header"
      className={cn(
        "grid grid-rows-[auto_1fr] place-items-center gap-1.5 text-center has-data-[slot=alert-dialog-media]:grid-rows-[auto_auto_1fr] has-data-[slot=alert-dialog-media]:gap-x-4 sm:group-data-[size=default]/alert-dialog-content:place-items-start sm:group-data-[size=default]/alert-dialog-content:text-left sm:group-data-[size=default]/alert-dialog-content:has-data-[slot=alert-dialog-media]:grid-rows-[auto_1fr]",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogFooter({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 max-sm:*:h-11 group-data-[size=sm]/alert-dialog-content:grid group-data-[size=sm]/alert-dialog-content:grid-cols-2 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogMedia({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-dialog-media"
      className={cn(
        "mb-2 inline-flex size-10 items-center justify-center rounded-md bg-muted sm:group-data-[size=default]/alert-dialog-content:row-span-2 *:[svg:not([class*='size-'])]:size-6",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Title>) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn(
        "text-card-title sm:group-data-[size=default]/alert-dialog-content:group-has-data-[slot=alert-dialog-media]/alert-dialog-content:col-start-2",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof AlertDialogPrimitive.Description>) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn(
        "text-sm text-balance text-muted-foreground md:text-pretty *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

function AlertDialogAction({
  className,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button
      data-slot="alert-dialog-action"
      className={cn(className)}
      {...props}
    />
  )
}

function AlertDialogCancel({
  className,
  variant = "outline",
  size = "default",
  disabled,
  ...props
}: AlertDialogPrimitive.Close.Props &
  Pick<React.ComponentProps<typeof Button>, "variant" | "size">) {
  const busy = React.useContext(BusyContext)
  return (
    <AlertDialogPrimitive.Close
      data-slot="alert-dialog-cancel"
      className={cn(className)}
      disabled={disabled || busy}
      render={<Button variant={variant} size={size} />}
      {...props}
    />
  )
}

/**
 * The confirming button (destructive by default). While the dialog is busy it
 * reads `busyLabel` with a spinner, so a slow request looks like progress
 * rather than a frozen dialog.
 */
function AlertDialogConfirm({
  busyLabel,
  variant = "destructive",
  disabled,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { busyLabel: string }) {
  const busy = React.useContext(BusyContext)
  return (
    <Button data-slot="alert-dialog-confirm" variant={variant} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy ? (
        <>
          <Loader2Icon className="animate-spin" />
          {busyLabel}
        </>
      ) : (
        children
      )}
    </Button>
  )
}

export {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogConfirm,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
}
