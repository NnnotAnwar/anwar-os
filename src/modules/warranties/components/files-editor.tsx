"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import { Camera, FolderOpen, Search, TriangleAlertIcon, X } from "@/components/icons"
import { fieldClass } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { safeAction } from "@/lib/optimistic"
import { cn } from "@/lib/utils"
import { ItemIcon } from "@/modules/files/components/file-type-icon"
import { rawHref } from "@/modules/files/lib/links"
import { filePercent } from "@/modules/files/lib/upload-progress"
import { checkUpload, formatBytes } from "@/modules/files/lib/validation"
import type { PickableFile } from "../files"
import { fileKindLabels, warrantyFileKinds, type LinkedFile, type WarrantyFileKind } from "../schema"
import { confirmWarrantyUpload, prepareWarrantyUpload, searchWarrantyFiles } from "../server-actions"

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

/** Uploads into Files → Warranties (the files module's own two steps); throws an Error people can read. */
async function uploadFile(file: File, onProgress: (loaded: number) => void): Promise<PickableFile> {
  const check = checkUpload(file)
  if (!check.ok) throw new Error(check.error)
  const prepared = await prepareWarrantyUpload({ name: file.name, size: file.size, type: file.type })
  if (!prepared.ok) throw new Error(prepared.error)
  await put(prepared.value.url, file, prepared.value.mime, onProgress)
  const confirmed = await confirmWarrantyUpload({ key: prepared.value.key, name: file.name, folderId: prepared.value.folderId })
  if (!confirmed.ok) throw new Error(confirmed.error)
  return confirmed.value
}

type Upload = { id: string; name: string; loaded: number; size: number; error?: string }

/**
 * The receipt and the other files of a purchase, as a controlled list: a photo
 * taken now (kept privately in Files → Warranties) or a file already in Files,
 * each marked Receipt / Invoice / Warranty card / Manual / Other. The form
 * keeps them until it saves; the purchase's page links them at once.
 */
export function FilesEditor({
  files,
  onAdd,
  onRemove,
  onKind,
  onBusy,
  label = "Receipt and files",
}: {
  files: LinkedFile[]
  onAdd: (file: PickableFile, kind: WarrantyFileKind) => void
  onRemove: (file: LinkedFile) => void
  onKind: (file: LinkedFile, kind: WarrantyFileKind) => void
  onBusy?: (busy: boolean) => void
  label?: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [uploads, setUploads] = useState<Upload[]>([])
  const [picking, setPicking] = useState(false)
  const busy = uploads.some((u) => !u.error)
  const nextKind: WarrantyFileKind = files.some((f) => f.kind === "receipt") ? "other" : "receipt"

  useEffect(() => onBusy?.(busy), [busy, onBusy])

  async function upload(chosen: File) {
    const id = crypto.randomUUID()
    const kind = nextKind
    const patch = (next: Partial<Upload>) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...next } : u)))
    setUploads((list) => [...list, { id, name: chosen.name, loaded: 0, size: chosen.size }])
    try {
      onAdd(await uploadFile(chosen, (loaded) => patch({ loaded })), kind)
      setUploads((list) => list.filter((u) => u.id !== id))
    } catch (e) {
      patch({ error: e instanceof Error ? e.message : "The upload failed." })
    }
  }

  return (
    <fieldset className="grid gap-2">
      <legend className="text-small mb-1.5 text-muted-foreground">{label}</legend>
      {files.length > 0 && (
        <ul className="motion-list grid gap-1.5" aria-label="Linked files">
          {files.map((file) => (
            <li key={file.id} className="flex min-h-11 flex-wrap items-center gap-1 rounded-lg bg-field py-1 pr-1 sm:flex-nowrap">
              <a
                href={rawHref(file.id, "inline")}
                target="_blank"
                rel="noopener"
                className="flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-2.5 rounded-lg px-2 py-1 outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ItemIcon item={{ kind: "file", mime: file.mime }} />
                <span className="grid min-w-0 flex-1">
                  <span className="text-body truncate">{file.name}</span>
                  {file.size > 0 && <span className="text-caption text-muted-foreground tabular-nums">{formatBytes(file.size)}</span>}
                </span>
              </a>
              <div className="ml-auto flex shrink-0 items-center gap-1 max-sm:pl-2">
                <select
                  aria-label={`What ${file.name} is`}
                  value={file.kind}
                  onChange={(e) => onKind(file, e.target.value as WarrantyFileKind)}
                  className={cn(fieldClass, "h-11 w-36 md:h-8")}
                >
                  {warrantyFileKinds.map((k) => (
                    <option key={k} value={k}>
                      {fileKindLabels[k]}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-11 shrink-0 text-muted-foreground md:size-9"
                  onClick={() => onRemove(file)}
                  aria-label={`Unlink ${file.name}`}
                >
                  <X />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {uploads.length > 0 && (
        <ul className="motion-list grid grid-cols-1 gap-1.5" aria-live="polite" aria-label="Uploads">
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
                {u.error && <p className="text-caption wrap-anywhere text-destructive">{u.error}</p>}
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
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const chosen = e.target.files?.[0]
            e.target.value = ""
            if (chosen) void upload(chosen)
          }}
        />
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => input.current?.click()}>
          <Camera />
          {nextKind === "receipt" ? "Photo of the receipt" : "Photo or PDF"}
        </Button>
        <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={() => setPicking(true)}>
          <FolderOpen />
          Choose from Files
        </Button>
      </div>
      <FilePicker
        open={picking}
        onOpenChange={setPicking}
        exclude={files.map((f) => f.id)}
        onPick={(picked) => {
          onAdd(picked, nextKind)
          setPicking(false)
        }}
      />
    </fieldset>
  )
}

function FilePicker({
  open,
  onOpenChange,
  onPick,
  exclude,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (file: PickableFile) => void
  exclude: string[]
}) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<PickableFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const shown = (results ?? []).filter((f) => !exclude.includes(f.id))

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(
      () =>
        start(async () => {
          const result = await safeAction(() => searchWarrantyFiles({ query }))
          if (!result.ok) return setError(result.error)
          setError(null)
          setResults(result.value)
        }),
      query ? 250 : 0,
    )
    return () => clearTimeout(timer)
  }, [open, query])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose a file</DialogTitle>
          <DialogDescription>It stays where it is in Files.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="warranty-file-search" className="sr-only">
            Search files
          </label>
          <Input
            id="warranty-file-search"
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
          ) : results && shown.length === 0 ? (
            <p className="text-meta text-muted-foreground">{query ? "No files match." : "No files yet."}</p>
          ) : (
            <ul className="grid gap-1">
              {shown.map((file) => (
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
