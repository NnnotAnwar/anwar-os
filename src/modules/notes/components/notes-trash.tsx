"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { RotateCcw, Trash2 } from "@/components/icons"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogConfirm,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import { formatRelative } from "@/lib/time"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import type { TrashedNote } from "../schema"
import { emptyNotesTrash, purgeNotes, restoreNote } from "../server-actions"

/** Deleted notes: restore one (with the pages that went with it), or delete for good. */
export function NotesTrash({ notes, locale, now }: { notes: TrashedNote[]; locale: string; now: string }) {
  const router = useRouter()
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [, startTransition] = useTransition()
  const [emptying, setEmptying] = useState(false)
  const [emptyOpen, setEmptyOpen] = useState(false)
  // The note "Delete forever" asks about (kept while the dialog fades out).
  const [purging, setPurging] = useState<TrashedNote | null>(null)
  const [purgeOpen, setPurgeOpen] = useState(false)
  useCloseOnHide(emptyOpen || purgeOpen, () => {
    setEmptyOpen(false)
    setPurgeOpen(false)
  })
  const nowDate = new Date(now)
  const shown = notes.filter((n) => !gone.has(n.id))

  function hide(id: string, hidden: boolean) {
    setGone((prev) => {
      const next = new Set(prev)
      if (hidden) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function restore(note: TrashedNote) {
    hide(note.id, true)
    startTransition(async () => {
      const result = await safeAction(() => restoreNote({ id: note.id }))
      if (!result.ok) {
        hide(note.id, false)
        return void toast.error(result.error)
      }
      toast.success(`“${note.title}” restored`, {
        action: { label: "Open", onClick: () => router.push(`/app/notes/${note.id}`) },
      })
    })
  }

  function purge(note: TrashedNote) {
    hide(note.id, true)
    startTransition(async () => {
      const result = await safeAction(() => purgeNotes({ ids: [note.id] }))
      if (!result.ok) {
        hide(note.id, false)
        return void toast.error(result.error)
      }
      toast.success(`“${note.title}” deleted for good`)
    })
  }

  async function emptyAll() {
    setEmptying(true)
    const result = await emptyNotesTrash().catch(() => null)
    setEmptying(false)
    if (!result?.ok) return void toast.error(result?.error ?? "The trash wasn't emptied. Try again.")
    setEmptyOpen(false)
    setGone(new Set(notes.map((n) => n.id)))
    toast.success("Trash emptied")
  }

  if (shown.length === 0) {
    return (
      <p className="text-meta rounded-xl border border-dashed border-hairline px-4 py-10 text-center text-muted-foreground">
        The trash is empty. Deleted notes wait here until you restore them or delete them for good.
      </p>
    )
  }

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
        <p className="text-meta flex-1 text-muted-foreground">
          Deleted notes stay here, off /writing, until you restore them or delete them for good.
        </p>
        <AlertDialog open={emptyOpen} onOpenChange={setEmptyOpen} busy={emptying}>
          <AlertDialogTrigger render={<Button variant="ghost" size="lg" className="shrink-0 hover:text-destructive" />}>
            Empty trash
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {shown.length === 1 ? "this note" : `all ${shown.length} notes`} for good?</AlertDialogTitle>
              <AlertDialogDescription>
                Everything in the trash, with the pages inside, is deleted. This can&apos;t be undone. Pictures stay in
                Files → Notes.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep them</AlertDialogCancel>
              <AlertDialogConfirm busyLabel="Deleting…" onClick={() => void emptyAll()}>
                Delete for good
              </AlertDialogConfirm>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      <ul className="motion-list glass divide-y divide-hairline overflow-hidden rounded-xl">
        {shown.map((note) => (
          <li key={note.id} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-body-strong truncate">
                {note.icon && `${note.icon} `}
                {note.title}
              </span>
              <span className="text-caption text-muted-foreground">
                Deleted {formatRelative(new Date(note.deletedAt), nowDate, locale)}
                {note.pagesInside > 0 && ` · with ${note.pagesInside} ${note.pagesInside === 1 ? "page" : "pages"} inside`}
              </span>
            </span>
            <span className="flex shrink-0 gap-1 max-sm:-ml-2.5 max-sm:basis-full">
              <Button variant="ghost" size="lg" onClick={() => restore(note)}>
                <RotateCcw />
                Restore
              </Button>
              <Button variant="ghost" size="lg" onClick={() => {
                  setPurging(note)
                  setPurgeOpen(true)
                }}
                className="text-muted-foreground hover:text-destructive">
                <Trash2 />
                Delete forever
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <AlertDialog open={purgeOpen} onOpenChange={setPurgeOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete forever?</AlertDialogTitle>
            <AlertDialogDescription>
              {purging && purging.pagesInside > 0
                ? `This note and the ${purging.pagesInside === 1 ? "page" : `${purging.pagesInside} pages`} inside can't be restored.`
                : "This note can't be restored."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogConfirm
              busyLabel="Deleting…"
              onClick={() => {
                if (purging) purge(purging)
                setPurgeOpen(false)
              }}
            >
              Delete forever
            </AlertDialogConfirm>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
