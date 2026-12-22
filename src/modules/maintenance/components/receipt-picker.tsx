"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { Camera, FolderOpen, Search, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { ItemIcon } from "@/modules/files/components/file-type-icon"
import { checkUpload, formatBytes } from "@/modules/files/lib/validation"
import type { ReceiptFile } from "../receipts"
import { confirmReceiptUpload, prepareReceiptUpload, searchReceipts } from "../server-actions"

/** PUT straight to object storage with progress (fetch has no upload progress). */
function put(url: string, file: File, mime: string, onProgress: (loaded: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("PUT", url)
    xhr.setRequestHeader("Content-Type", mime)
    xhr.upload.onprogress = (e) => onProgress(e.loaded)
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Storage refused the upload (${xhr.status}).`)))
    xhr.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."))
    xhr.send(file)
  })
}

/** Uploads a receipt into Files → Receipts; throws an Error with a message people can read. */
async function uploadReceipt(file: File, onProgress: (loaded: number) => void): Promise<ReceiptFile> {
  const check = checkUpload(file)
  if (!check.ok) throw new Error(check.error)
  const prepared = await prepareReceiptUpload({ name: file.name, size: file.size, type: file.type })
  if (!prepared.ok) throw new Error(prepared.error)
  await put(prepared.value.url, file, prepared.value.mime, onProgress)
  const confirmed = await confirmReceiptUpload({ key: prepared.value.key, name: file.name, folderId: prepared.value.folderId })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value
}

type Picked = Pick<ReceiptFile, "id" | "name" | "mime">

/**
 * One receipt for a history entry: a photo taken now (saved privately in
 * Files → Receipts through the files module's own upload) or a file already
 * in Files.
 */
export function ReceiptPicker({ file, onChange, onBusy }: { file: Picked | null; onChange: (file: Picked | null) => void; onBusy?: (busy: boolean) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)

  useEffect(() => onBusy?.(progress !== null), [progress, onBusy])

  async function upload(chosen: File) {
    setError(null)
    setProgress(0)
    try {
      onChange(await uploadReceipt(chosen, (loaded) => setProgress(chosen.size ? Math.round((loaded / chosen.size) * 100) : 100)))
    } catch (e) {
      setError(e instanceof Error ? e.message : "The upload failed.")
    } finally {
      setProgress(null)
    }
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="text-small mb-1.5 text-muted-foreground">Receipt (optional)</legend>
      {file ? (
        <div className="flex min-h-11 items-center gap-2.5 rounded-lg bg-field px-2 py-1.5">
          <ItemIcon item={{ kind: "file", mime: file.mime }} />
          <span className="text-body min-w-0 flex-1 truncate">{file.name}</span>
          <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-9" onClick={() => onChange(null)} aria-label={`Remove ${file.name}`}>
            <X />
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <input
            ref={input}
            type="file"
            accept="image/*,application/pdf"
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const chosen = e.target.files?.[0]
              e.target.value = ""
              if (chosen) void upload(chosen)
            }}
          />
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => input.current?.click()} disabled={progress !== null}>
            <Camera />
            {progress !== null ? (progress < 100 ? `Uploading ${progress}%` : "Saving…") : "Photo or PDF"}
          </Button>
          <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setPicking(true)} disabled={progress !== null}>
            <FolderOpen />
            Choose from Files
          </Button>
        </div>
      )}
      {error && (
        <p role="alert" className="text-caption text-destructive">
          {error}
        </p>
      )}
      <FilePicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(picked) => {
          onChange(picked)
          setPicking(false)
        }}
      />
    </fieldset>
  )
}

function FilePicker({ open, onOpenChange, onPick }: { open: boolean; onOpenChange: (open: boolean) => void; onPick: (file: ReceiptFile) => void }) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<ReceiptFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  useEffect(() => {
    if (!open) return
    // An older search that answers late must not replace a newer one.
    let live = true
    const timer = setTimeout(
      () =>
        start(async () => {
          const result = await safeAction(() => searchReceipts({ query }))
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose a receipt</DialogTitle>
          <DialogDescription>It stays where it is in Files.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="maintenance-file-search" className="sr-only">
            Search files
          </label>
          <Input
            id="maintenance-file-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name or tag"
            autoComplete="off"
            className="h-11 pl-9 md:h-9"
          />
        </div>
        <div className="min-h-0 overflow-y-auto" aria-busy={pending}>
          {error ? (
            <p className="text-meta text-destructive">{error}</p>
          ) : results && results.length === 0 ? (
            <p className="text-meta text-muted-foreground">{query ? "No files match." : "No files yet."}</p>
          ) : (
            <ul className="grid gap-1">
              {(results ?? []).map((file) => (
                <li key={file.id}>
                  <button
                    type="button"
                    onClick={() => onPick(file)}
                    className="flex min-h-12 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <ItemIcon item={{ kind: "file", mime: file.mime }} />
                    <span className="grid min-w-0 flex-1">
                      <span className="text-body truncate">{file.name}</span>
                      <span className="text-caption truncate text-muted-foreground tabular-nums">
                        {formatBytes(file.size)}
                        {file.folderName && ` · ${file.folderName}`}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
