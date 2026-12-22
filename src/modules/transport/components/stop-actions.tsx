"use client"

import { useLayoutEffect, useState, useTransition } from "react"
import { safeAction } from "@/lib/optimistic"
import { toast } from "sonner"
import { ArrowDown, ArrowUp, Pencil, Trash2 } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { removeWithUndo } from "@/lib/undo-toast"
import type { SavedStop } from "../schema"
import { moveStop, removeStop } from "../server-actions"
import { StopEditor } from "./stop-editor"

/** A saved stop's buttons on the page: edit, move up / down (the first is in the morning brief), remove with Undo. */
export function StopActions({
  stop,
  first,
  last,
  onHide,
  onRestore,
}: {
  stop: SavedStop
  first: boolean
  last: boolean
  onHide: (id: string) => void
  onRestore: (id: string) => void
}) {
  const [editing, setEditing] = useState(false)
  // The page is kept alive when left: the edit dialog would be open again on the next visit.
  useLayoutEffect(() => () => setEditing(false), [])
  const [moving, startMove] = useTransition()
  const title = stop.label || stop.name

  function move(direction: "up" | "down") {
    startMove(async () => {
      const res = await safeAction(() => moveStop({ id: stop.id, direction }))
      if (!res.ok) toast.error(res.error)
    })
  }

  function remove() {
    removeWithUndo({
      message: `“${title}” removed`,
      hide: () => onHide(stop.id),
      restore: () => onRestore(stop.id),
      commit: () => removeStop({ id: stop.id }),
    })
  }

  return (
    <div className="-my-1 -mr-1.5 flex shrink-0 items-center">
      {!first && (
        <Button variant="ghost" size="icon" className="size-11 md:size-8" onClick={() => move("up")} disabled={moving} aria-label={`Move ${title} up`}>
          <ArrowUp />
        </Button>
      )}
      {!last && (
        <Button variant="ghost" size="icon" className="size-11 md:size-8 max-sm:hidden" onClick={() => move("down")} disabled={moving} aria-label={`Move ${title} down`}>
          <ArrowDown />
        </Button>
      )}
      <Button variant="ghost" size="icon" className="size-11 md:size-8" onClick={() => setEditing(true)} aria-label={`Edit ${title}`}>
        <Pencil />
      </Button>
      <Button variant="ghost" size="icon" className="size-11 md:size-8" onClick={remove} aria-label={`Remove ${title}`}>
        <Trash2 />
      </Button>
      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="glass glass-menu max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit {title}</DialogTitle>
            <DialogDescription>Platforms, lines, a label and when it shows on Today.</DialogDescription>
          </DialogHeader>
          {editing && <StopEditor stop={stop} onDone={() => setEditing(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  )
}
