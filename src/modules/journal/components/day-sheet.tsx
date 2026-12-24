"use client"

import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"
import { Trash2 } from "@/components/icons"
import { Sheet } from "@/components/sheet"
import { Button } from "@/components/ui/button"
import { safeAction } from "@/lib/optimistic"
import type { JournalEntry } from "../schema"
import { deleteJournalEntry, saveJournalEntry } from "../server-actions"
import { EntryEditor } from "./entry-editor"

/** Any day's entry (from the heat-map, the list or search), in a sheet: edit, or delete with Undo. */
export function DaySheet({
  day,
  label,
  entry,
  future,
  closeHref,
}: {
  day: string
  label: string
  entry: JournalEntry | null
  future: boolean
  closeHref: string
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  // The address (?day=) opens it. The sheet comes up after that, and leaves
  // before the address changes back, so it moves both ways.
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true))
    return () => {
      cancelAnimationFrame(frame)
      setOpen(false)
    }
  }, [day])
  // Leaving the page hides the sheet too; only closing it changes the address.
  const closed = useRef(false)
  const close = () => {
    closed.current = true
    setOpen(false)
  }
  const onClosed = () => {
    if (!closed.current) return
    closed.current = false
    router.replace(closeHref, { scroll: false })
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()} onClosed={onClosed} title={label} description={future ? "This day hasn't come yet." : "A face and one line. Each saves on its own."}>
      <div className="grid gap-4 p-4">
        {future ? (
          <p className="text-meta text-muted-foreground">Come back that evening.</p>
        ) : (
          <EntryEditor key={day} day={day} entry={entry} dayLabel={label} autoFocus={!entry} />
        )}
        <div className="flex items-center justify-between gap-2">
          {entry ? (
            <Button
              variant="destructive"
              size="lg"
              disabled={pending}
              className="h-11 md:h-9"
              onClick={() =>
                start(async () => {
                  const result = await safeAction(() => deleteJournalEntry({ day }))
                  if (!result.ok) {
                    toast.error(result.error)
                    return
                  }
                  const previous = result.value.previous
                  close()
                  toast(`Deleted ${label}`, {
                    action: previous
                      ? {
                          label: "Undo",
                          onClick: () =>
                            void safeAction(() => saveJournalEntry({ day, mood: previous.mood, text: previous.text })).then((undone) => !undone.ok && toast.error(undone.error)),
                        }
                      : undefined,
                  })
                })
              }
            >
              <Trash2 />
              Delete
            </Button>
          ) : (
            <span />
          )}
          <Button variant="ghost" size="lg" className="h-11 md:h-9" onClick={close}>
            Done
          </Button>
        </div>
      </div>
    </Sheet>
  )
}
