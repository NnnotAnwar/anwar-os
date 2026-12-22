"use client"

import { useEffect, useMemo, useState } from "react"
import { toast } from "sonner"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { foldAccents } from "@/lib/search-text"
import { cn } from "@/lib/utils"
import { pageTree, withDescendants, type PageNode } from "../schema"
import { listPages, moveNote } from "../server-actions"

/** Pick the page a note goes inside, or the top level. Saves at once. */
export function NoteMove({
  noteId,
  parentId,
  open,
  onOpenChange,
  onMoved,
}: {
  noteId: string
  parentId: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onMoved: () => void
}) {
  const [pages, setPages] = useState<PageNode[] | null>(null)
  const [filter, setFilter] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    let live = true
    listPages()
      .then((list) => live && setPages(list))
      .catch(() => live && setPages([]))
    return () => {
      live = false
    }
  }, [open])

  const choices = useMemo(() => {
    if (!pages) return []
    // Not into itself, nor into a page inside it.
    const blocked = withDescendants(noteId, pageTree(pages).children)
    const fold = (text: string) => foldAccents(text).toLowerCase()
    const q = fold(filter.trim())
    return pages.filter((p) => !blocked.has(p.id) && (!q || fold(p.title).includes(q)))
  }, [pages, noteId, filter])

  async function move(to: string | null) {
    if (to === parentId) return onOpenChange(false)
    setBusy(true)
    const result = await moveNote({ id: noteId, parentId: to }).catch(() => null)
    setBusy(false)
    if (!result?.ok) return void toast.error(result?.error ?? "The note wasn't moved. Check your connection and try again.")
    onOpenChange(false)
    const where = to ? pages?.find((p) => p.id === to)?.title : null
    toast.success(where ? `Moved into “${where}”` : "Moved to the top level")
    onMoved()
  }

  const row =
    "flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-base outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 md:text-sm"

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setFilter("")
      }}
    >
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Move to…</DialogTitle>
          <DialogDescription>Put this note inside another page, or back at the top level.</DialogDescription>
        </DialogHeader>
        <label htmlFor="note-move-filter" className="sr-only">
          Find a page
        </label>
        <Input
          id="note-move-filter"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Find a page"
          autoComplete="off"
          className="h-9"
        />
        <ul className="-mx-1 grid grid-cols-1 content-start overflow-y-auto px-1" aria-busy={!pages}>
          {!filter && (
            <li>
              <button type="button" className={cn(row, parentId === null && "bg-secondary")} disabled={busy} onClick={() => void move(null)}>
                Top level
              </button>
            </li>
          )}
          {pages === null && <li className="px-3 py-2 text-muted-foreground">Loading pages…</li>}
          {pages && choices.length === 0 && <li className="px-3 py-2 text-muted-foreground">No other pages to move it into.</li>}
          {choices.map((page) => (
            <li key={page.id}>
              <button
                type="button"
                className={cn(row, page.id === parentId && "bg-secondary")}
                disabled={busy}
                onClick={() => void move(page.id)}
              >
                {page.icon && <span aria-hidden>{page.icon}</span>}
                <span className="truncate">{page.title}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  )
}
