"use client"

import { useRef, useState, useTransition, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowUpRight, Download, Trash2 } from "@/components/icons"
import { NAV_BACK } from "@/components/motion"
import { pendingRemovals } from "@/components/list/pending"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogConfirm,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button, buttonVariants } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { attachedToSummary } from "../lib/attached-to"
import { folderHref, rawHref } from "../lib/links"
import { normalizeTags, previewKind } from "../lib/validation"
import type { FileItem } from "../schema"
import { deleteFile, fileAttachments, updateFile } from "../server-actions"

/** Name, description and tags for one file, plus open (in a new tab), download and delete. */
export function FileDetails({ file }: { file: FileItem }) {
  const router = useRouter()
  const [name, setName] = useState(file.name)
  const [description, setDescription] = useState(file.description)
  const [tags, setTags] = useState(file.tags.join(", "))
  const [error, setError] = useState<string | null>(null)
  const [saving, startSaving] = useTransition()
  // Set while asking about a file that's attached elsewhere: what it's attached to.
  const [attachedTo, setAttachedTo] = useState<string | null>(null)
  const checking = useRef(false)
  useCloseOnHide(attachedTo !== null, () => setAttachedTo(null))
  const dirty = name !== file.name || description !== file.description || normalizeTags(tags).join(",") !== file.tags.join(",")

  function save(e: FormEvent) {
    e.preventDefault()
    startSaving(async () => {
      const result = await safeAction(() => updateFile({ id: file.id, name, description, tags: normalizeTags(tags) }))
      if (!result.ok) return setError(result.error)
      setError(null)
      setTags(result.value.tags.join(", "))
      setName(result.value.name)
      toast.success("Changes saved")
      router.refresh()
    })
  }

  /** Asks first when the file is attached elsewhere (it leaves there too); otherwise one tap. */
  async function askToRemove() {
    if (checking.current) return
    checking.current = true
    const found = await safeAction(() => fileAttachments({ fileIds: [file.id], folderIds: [] }))
    checking.current = false
    const summary = found.ok ? attachedToSummary(found.value.map((a) => a.label)) : null
    if (summary) setAttachedTo(summary)
    else remove()
  }

  /** One tap: back to the folder at once; Undo brings the file back here. */
  function remove() {
    setAttachedTo(null)
    const key = `file:${file.id}`
    removeWithUndo({
      message: `“${file.name}” deleted`,
      hide: () => {
        pendingRemovals.add(key)
        router.push(folderHref(file.folderId), { transitionTypes: NAV_BACK })
      },
      restore: () => {
        pendingRemovals.remove(key)
        router.push(`/app/files/file/${file.id}`)
      },
      commit: () => deleteFile({ id: file.id }),
    })
  }

  return (
    <>
      <form onSubmit={save} className="glass grid content-start gap-4 rounded-xl p-4">
        <div className="grid gap-1.5">
          <label htmlFor="file-name" className="text-meta text-muted-foreground">
            Name
          </label>
          <Input id="file-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoComplete="off" />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="file-description" className="text-meta text-muted-foreground">
            Description
          </label>
          <Textarea
            id="file-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={2000}
            placeholder="e.g. Signed lease, valid until 2028"
            className="min-h-20"
          />
        </div>
        <div className="grid gap-1.5">
          <label htmlFor="file-tags" className="text-meta text-muted-foreground">
            Tags
          </label>
          <Input
            id="file-tags"
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="e.g. housing, contracts"
            aria-describedby="file-tags-hint"
            autoComplete="off"
          />
          <p id="file-tags-hint" className="text-caption text-muted-foreground">
            Separate with commas. Search finds files by tag.
          </p>
        </div>
        {error && <p className="text-caption rounded-lg bg-error-surface px-2 py-1.5 text-destructive">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!dirty || saving}>
            Save changes
          </Button>
          {previewKind(file.mime) && (
            // A tab of its own: iOS shows every page of a PDF there, not only the first.
            <a href={rawHref(file.id, "inline")} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "outline" }), "max-md:h-11")}>
              <ArrowUpRight />
              Open
            </a>
          )}
          <a href={rawHref(file.id, "download")} className={cn(buttonVariants({ variant: "outline" }), "max-md:h-11")}>
            <Download />
            Download
          </a>
          <Button type="button" variant="ghost" className="ml-auto text-destructive" onClick={() => void askToRemove()}>
            <Trash2 />
            Delete
          </Button>
        </div>
      </form>
        <AlertDialog open={attachedTo !== null} onOpenChange={(o) => !o && setAttachedTo(null)}>
          <AlertDialogContent className="glass glass-menu">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-card-title">Delete “{file.name}”?</AlertDialogTitle>
              <AlertDialogDescription>It&apos;s also taken off everything it&apos;s attached to.</AlertDialogDescription>
            </AlertDialogHeader>
            <p className="text-meta rounded-lg bg-warning-surface px-2 py-1.5 wrap-anywhere text-warning-text">Attached to: {attachedTo}</p>
            <AlertDialogFooter>
              <AlertDialogCancel>Keep file</AlertDialogCancel>
              <AlertDialogConfirm busyLabel="Deleting…" onClick={remove}>
                Delete
              </AlertDialogConfirm>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
    </>
  )
}
