"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Check, FolderOpen, Search, Ticket, TriangleAlertIcon, Upload, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { useCloseOnHide } from "@/lib/use-close-on-hide"
import { cn } from "@/lib/utils"
import { ItemIcon } from "@/modules/files/components/file-type-icon"
import { folderHref, rawHref } from "@/modules/files/lib/links"
import { filePercent } from "@/modules/files/lib/upload-progress"
import { formatBytes } from "@/modules/files/lib/validation"
import { MAX_FILES, type AttachedFile } from "../schema"
import { attachFiles, detachFile, searchFiles, type PickableFile } from "../server-actions"
import { Section } from "./bits"
import { uploadToTrip } from "./upload"

type Upload = {
  id: string
  name: string
  loaded: number
  size: number
  error?: string
}

/**
 * Tickets and bookings: Files items attached to the trip. Uploads land in
 * Files → Trips → <trip>; "Choose from Files" links what's already there.
 * Detaching leaves the file in Files.
 */
export function TicketsSection({ tripId, files, folderId }: { tripId: string; files: AttachedFile[]; folderId: string | null }) {
  const input = useRef<HTMLInputElement>(null)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [picking, setPicking] = useState(false)
  useCloseOnHide(picking, () => setPicking(false))
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [, start] = useTransition()
  const shown = files.filter((f) => !gone.has(f.id))
  const full = shown.length >= MAX_FILES

  async function upload(file: File) {
    const id = crypto.randomUUID()
    const patch = (next: Partial<Upload>) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...next } : u)))
    setUploads((list) => [...list, { id, name: file.name, loaded: 0, size: file.size }])
    try {
      await uploadToTrip(tripId, file, {
        onProgress: (loaded) => patch({ loaded }),
      })
      setUploads((list) => list.filter((u) => u.id !== id))
    } catch (error) {
      patch({
        error: error instanceof Error ? error.message : "The upload failed.",
      })
    }
  }

  function detach(file: AttachedFile) {
    setGone((s) => new Set(s).add(file.id))
    start(async () => {
      const result = await safeAction(() => detachFile({ id: tripId, fileId: file.id }))
      if (!result.ok) {
        setGone((s) => {
          const next = new Set(s)
          next.delete(file.id)
          return next
        })
        toast.error(result.error)
      } else toast.success(`${file.name} detached. It's still in Files.`)
    })
  }

  return (
    <Section id="tickets" title="Tickets & bookings" icon={Ticket}>
      {shown.length === 0 && uploads.length === 0 && (
        <p className="text-meta text-muted-foreground">Boarding passes, train tickets, booking confirmations: PDFs or photos, kept privately in Files.</p>
      )}
      {shown.length > 0 && (
        <ul className="grid gap-1" aria-label="Attached files">
          {shown.map((file) => (
            <li key={file.id} className="flex min-h-11 items-center gap-1 rounded-lg bg-field pr-1">
              <a
                href={rawHref(file.id, "inline")}
                target="_blank"
                rel="noopener"
                className="flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ItemIcon item={{ kind: "file", mime: file.mime }} />
                <span className="grid min-w-0 flex-1">
                  <span className="text-body truncate">{file.name}</span>
                  <span className="text-caption text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>
                </span>
              </a>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-11 shrink-0 text-muted-foreground md:size-9"
                onClick={() => detach(file)}
                aria-label={`Detach ${file.name}`}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {uploads.length > 0 && (
        <ul className="grid grid-cols-1 gap-1.5" aria-live="polite" aria-label="Uploads">
          {uploads.map((u) => {
            const pct = filePercent(u.loaded, u.size)
            return (
              <li key={u.id} className="grid grid-cols-1 gap-1 rounded-lg bg-field px-3 py-2">
                <div className="flex items-center gap-2">
                  {u.error && <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" aria-label="Failed" />}
                  <span className="text-meta min-w-0 flex-1 truncate">{u.name}</span>
                  {u.error ? (
                    <button
                      type="button"
                      onClick={() => setUploads((list) => list.filter((x) => x.id !== u.id))}
                      className="text-caption min-h-11 rounded px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0"
                    >
                      Dismiss
                    </button>
                  ) : (
                    <span className="text-caption text-muted-foreground tabular-nums">{pct < 100 ? `${pct}%` : "Saving…"}</span>
                  )}
                </div>
                {u.error ? (
                  <p className="text-caption wrap-anywhere text-destructive">{u.error}</p>
                ) : (
                  <div
                    className="h-1 overflow-hidden rounded-full bg-muted"
                    role="progressbar"
                    aria-label={`Uploading ${u.name}`}
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept="image/*,application/pdf"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const chosen = Array.from(e.target.files ?? []).slice(0, MAX_FILES - shown.length)
            e.target.value = ""
            for (const file of chosen) void upload(file)
          }}
        />
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => input.current?.click()} disabled={full}>
          <Upload />
          Upload
        </Button>
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setPicking(true)} disabled={full}>
          <FolderOpen />
          Choose from Files
        </Button>
      </div>
      {folderId && (
        <p className="text-caption text-muted-foreground">
          Uploads are kept in{" "}
          <Link href={folderHref(folderId)} className="text-text-accent underline-offset-2 hover:underline">
            Files → Trips
          </Link>
          ; only you can open them.
        </p>
      )}
      <FilePicker tripId={tripId} open={picking} onOpenChange={setPicking} attached={shown} />
    </Section>
  )
}

function FilePicker({
  tripId,
  open,
  onOpenChange,
  attached,
}: {
  tripId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  attached: AttachedFile[]
}) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<PickableFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const [adding, startAdding] = useTransition()
  const chosen = new Set(attached.map((f) => f.id))

  useEffect(() => {
    if (!open) return
    // An older search that answers late must not replace a newer one.
    let live = true
    const timer = setTimeout(
      () =>
        start(async () => {
          const result = await safeAction(() => searchFiles({ query }))
          if (!live) return
          if (!result.ok) return setError(result.error)
          setError(null)
          setResults(result.value)
        }),
      query ? 250 : 0,
    )
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [open, query])

  function pick(file: PickableFile) {
    if (chosen.has(file.id)) return
    startAdding(async () => {
      const result = await safeAction(() => attachFiles({ id: tripId, fileIds: [file.id] }))
      if (!result.ok) toast.error(result.error)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose from Files</DialogTitle>
          <DialogDescription>Tap files to attach them. They stay where they are in Files.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="trip-file-search" className="sr-only">
            Search files
          </label>
          <Input
            id="trip-file-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or tag"
            autoComplete="off"
            className="h-11 pl-9 md:h-9"
          />
        </div>
        <div className="min-h-0 overflow-y-auto" aria-busy={pending || adding}>
          {error ? (
            <p className="text-meta text-destructive">{error}</p>
          ) : results === null ? (
            <p className="text-meta text-muted-foreground">Loading…</p>
          ) : results.length === 0 ? (
            <p className="text-meta text-muted-foreground">{query ? "No files match." : "No files yet. Upload one instead."}</p>
          ) : (
            <ul className="grid grid-cols-1 gap-0.5">
              {!query && <li className="text-eyebrow px-2 pb-1 text-muted-foreground">Recent</li>}
              {results.map((file) => {
                const on = chosen.has(file.id)
                return (
                  <li key={file.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => pick(file)}
                      className={cn(
                        "flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50",
                        on && "bg-accent-500/10",
                      )}
                    >
                      <ItemIcon item={{ kind: "file", mime: file.mime }} />
                      <span className="grid min-w-0 flex-1">
                        <span className="text-body truncate">{file.name}</span>
                        <span className="text-caption truncate text-muted-foreground">
                          {[file.folderName, formatBytes(file.size)].filter(Boolean).join(" · ")}
                        </span>
                      </span>
                      {on && <Check className="size-4 shrink-0 text-text-accent" aria-hidden />}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
        <div className="flex justify-end">
          <Button type="button" onClick={() => onOpenChange(false)} className="h-11 md:h-9">
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
