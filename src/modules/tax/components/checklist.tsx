"use client"

import { useEffect, useOptimistic, useRef, useState, useTransition, type FormEvent } from "react"
import Link from "next/link"
import { toast } from "sonner"
import { Check, ChevronDown, FolderOpen, Plus, Search, Trash2, TriangleAlertIcon, Upload, X } from "@/components/icons"
import { Fill } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { safeAction } from "@/lib/optimistic"
import { removeWithUndo } from "@/lib/undo-toast"
import { cn } from "@/lib/utils"
import { ItemIcon } from "@/modules/files/components/file-type-icon"
import { folderHref, rawHref } from "@/modules/files/lib/links"
import { filePercent } from "@/modules/files/lib/upload-progress"
import { formatBytes } from "@/modules/files/lib/validation"
import type { PickableFile } from "../files"
import { statusLabels } from "../lib/labels"
import { BIRTH_NUMBER_MESSAGE, looksLikeBirthNumber } from "../lib/personal-id"
import { MAX_FILES_PER_ITEM, taxItemStatuses, type Suggestion, type TaxItem, type TaxItemStatus } from "../schema"
import { addItem, attachFiles, deleteItem, detachFile, searchFiles, updateItem } from "../server-actions"
import { chip } from "./bits"
import { uploadToPaper } from "./upload"

type Upload = { id: string; itemId: string; name: string; loaded: number; size: number; error?: string }

/**
 * The year's papers: tick one off with the circle, open it for the other
 * statuses (asked for, not needed), its files (upload, or pick from Files)
 * and a note. Suggestions from the answers, and anything else from the
 * library or by name, are added below.
 */
export function Checklist({
  year,
  items,
  suggestions,
  addable,
  folderId,
}: {
  year: number
  items: TaxItem[]
  suggestions: Suggestion[]
  addable: Suggestion[]
  folderId: string | null
}) {
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [uploads, setUploads] = useState<Upload[]>([])
  const [picking, setPicking] = useState<TaxItem | null>(null)
  const [adding, setAdding] = useState(false)
  const [pending, start] = useTransition()
  const shown = items.filter((i) => !gone.has(i.id))

  async function upload(item: TaxItem, file: File) {
    const id = crypto.randomUUID()
    const patch = (next: Partial<Upload>) => setUploads((list) => list.map((u) => (u.id === id ? { ...u, ...next } : u)))
    setUploads((list) => [...list, { id, itemId: item.id, name: file.name, loaded: 0, size: file.size }])
    try {
      await uploadToPaper(year, item.id, file, (loaded) => patch({ loaded }))
      setUploads((list) => list.filter((u) => u.id !== id))
    } catch (error) {
      patch({ error: error instanceof Error ? error.message : "The upload failed." })
    }
  }

  function remove(item: TaxItem) {
    removeWithUndo({
      message: `“${item.title}” removed`,
      hide: () => setGone((s) => new Set(s).add(item.id)),
      restore: () =>
        setGone((s) => {
          const next = new Set(s)
          next.delete(item.id)
          return next
        }),
      commit: () => deleteItem({ id: item.id }),
    })
  }

  function addPaper(kind: string, title?: string) {
    start(async () => {
      const result = await safeAction(() => addItem({ year, kind, title }))
      if (!result.ok) toast.error(result.error)
      else setAdding(false)
    })
  }

  return (
    <div className="grid grid-cols-1 gap-3">
      {shown.length === 0 ? (
        <p className="text-meta text-muted-foreground">No papers on the list. Add the ones you need below.</p>
      ) : (
        <ul className="motion-list grid grid-cols-1 gap-1.5" aria-label="Papers">
          {shown.map((item) => (
            <PaperRow
              key={item.id}
              item={item}
              uploads={uploads.filter((u) => u.itemId === item.id)}
              onDismissUpload={(id) => setUploads((list) => list.filter((u) => u.id !== id))}
              onUpload={(file) => void upload(item, file)}
              onPick={() => setPicking(item)}
              onRemove={() => remove(item)}
            />
          ))}
        </ul>
      )}

      {suggestions.length > 0 && (
        <div className="grid gap-1.5">
          <p className="text-caption text-muted-foreground">Suggested for your answers</p>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.map((s) => (
              <button key={s.id} type="button" disabled={pending} onClick={() => addPaper(s.id)} className={cn(chip(false), "flex items-center gap-1.5 border-dashed")}>
                <Plus className="size-3.5" />
                {s.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => setAdding(true)}>
          <Plus />
          Add a paper
        </Button>
        {folderId && (
          <p className="text-caption text-muted-foreground">
            Uploads are kept in{" "}
            <Link href={folderHref(folderId)} className="text-text-accent underline-offset-2 hover:underline">
              Files → Taxes → {year}
            </Link>
            ; only you can open them.
          </p>
        )}
      </div>

      <AddPaperDialog open={adding} onOpenChange={setAdding} addable={addable} pending={pending} onAdd={addPaper} />
      <FilePicker item={picking} onClose={() => setPicking(null)} />
    </div>
  )
}

function PaperRow({
  item,
  uploads,
  onDismissUpload,
  onUpload,
  onPick,
  onRemove,
}: {
  item: TaxItem
  uploads: Upload[]
  onDismissUpload: (id: string) => void
  onUpload: (file: File) => void
  onPick: () => void
  onRemove: () => void
}) {
  const [status, setStatus] = useOptimistic(item.status)
  const [, start] = useTransition()
  const input = useRef<HTMLInputElement>(null)
  const details = useRef<HTMLDetailsElement>(null)
  const done = status === "ready"
  const skipped = status === "not_needed"

  // Opened from search (…#paper-<id>): unfold it.
  useEffect(() => {
    if (window.location.hash === `#paper-${item.id}` && details.current) details.current.open = true
  }, [item.id])

  function setTo(next: TaxItemStatus) {
    start(async () => {
      setStatus(next)
      const result = await safeAction(() => updateItem({ id: item.id, status: next }))
      if (!result.ok) toast.error(result.error)
    })
  }

  function detach(fileId: string, name: string) {
    start(async () => {
      const result = await safeAction(() => detachFile({ id: item.id, fileId }))
      if (!result.ok) toast.error(result.error)
      else toast.success(`${name} detached. It's still in Files.`)
    })
  }

  // Uploads still on their way count too, or a second pick runs past the limit.
  const room = MAX_FILES_PER_ITEM - item.files.length - uploads.filter((u) => !u.error).length
  const full = room <= 0

  return (
    <li id={`paper-${item.id}`} className={cn("flex scroll-mt-28 items-start gap-1 rounded-xl bg-field pr-1", skipped && "opacity-70")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `${item.title}: have it. Mark as still to get` : `${item.title}: mark as have it`}
        onClick={() => setTo(done ? "missing" : "ready")}
        className="flex size-11 shrink-0 items-center justify-center rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <span
          className={cn(
            "flex size-6 items-center justify-center rounded-full border-2 transition-colors",
            done ? "border-primary bg-primary text-primary-foreground" : "border-field-border",
            skipped && "border-dashed",
          )}
        >
          {done && <Check className="size-3.5" />}
        </span>
      </button>
      <details ref={details} className="group min-w-0 flex-1">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg py-2 pr-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className={cn("text-body break-words", done && "text-muted-foreground line-through decoration-1", skipped && "text-muted-foreground")}>{item.title}</span>
            <span className="text-caption flex flex-wrap gap-x-2 text-muted-foreground">
              <span className={cn(status === "requested" && "text-text-accent", status === "missing" && "text-foreground")}>{statusLabels[status]}</span>
              {item.files.length > 0 && <span>{item.files.length === 1 ? "1 file" : `${item.files.length} files`}</span>}
              {item.note && <span className="truncate">{item.note}</span>}
            </span>
          </span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
        </summary>

        <div className="grid grid-cols-1 gap-3 pb-3">
          {(item.czech || item.hint) && (
            <div className="grid gap-1">
              {item.czech && <p className="text-caption font-medium">{item.czech}</p>}
              {item.hint && <p className="text-caption text-muted-foreground">{item.hint}</p>}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={`Status of ${item.title}`}>
            {taxItemStatuses.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} onClick={() => setTo(s)} className={chip(status === s)}>
                {statusLabels[s]}
              </button>
            ))}
          </div>

          {item.files.length > 0 && (
            <ul className="motion-list grid grid-cols-1 gap-1" aria-label={`Files of ${item.title}`}>
              {item.files.map((file) => (
                <li key={file.id} className="flex min-h-11 items-center gap-1 rounded-lg bg-background/60 pr-1">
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
                  <Button type="button" variant="ghost" size="icon" className="size-11 shrink-0 text-muted-foreground md:size-9" onClick={() => detach(file.id, file.name)} aria-label={`Detach ${file.name}`}>
                    <X />
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {uploads.length > 0 && (
            <ul className="motion-list grid grid-cols-1 gap-1.5" aria-live="polite" aria-label="Uploads">
              {uploads.map((u) => {
                const pct = filePercent(u.loaded, u.size)
                return (
                  <li key={u.id} className="grid grid-cols-1 gap-1 rounded-lg bg-background/60 px-3 py-2">
                    <div className="flex items-center gap-2">
                      {u.error && <TriangleAlertIcon className="size-3.5 shrink-0 text-destructive" aria-label="Failed" />}
                      <span className="text-meta min-w-0 flex-1 truncate">{u.name}</span>
                      {u.error ? (
                        <button type="button" onClick={() => onDismissUpload(u.id)} className="text-caption min-h-11 rounded px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-0">
                          Dismiss
                        </button>
                      ) : (
                        <span className="text-caption text-muted-foreground tabular-nums">{pct < 100 ? `${pct}%` : "Saving…"}</span>
                      )}
                    </div>
                    {u.error ? (
                      <p className="text-caption wrap-anywhere text-destructive">{u.error}</p>
                    ) : (
                      <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label={`Uploading ${u.name}`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                        <Fill percent={pct} />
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
                const picked = Array.from(e.target.files ?? [])
                const chosen = picked.slice(0, Math.max(0, room))
                e.target.value = ""
                if (chosen.length < picked.length) {
                  toast.error(`A paper holds up to ${MAX_FILES_PER_ITEM} files: ${picked.length - chosen.length} left out.`)
                }
                for (const file of chosen) onUpload(file)
              }}
            />
            <Button type="button" variant="outline" className="h-11 md:h-9" onClick={() => input.current?.click()} disabled={full}>
              <Upload />
              Upload
            </Button>
            <Button type="button" variant="ghost" className="h-11 md:h-9" onClick={onPick} disabled={full}>
              <FolderOpen />
              Choose from Files
            </Button>
          </div>

          <NoteField item={item} />

          <div className="flex justify-end">
            <Button type="button" variant="ghost" className="h-11 text-muted-foreground md:h-8" onClick={onRemove}>
              <Trash2 />
              Remove from the list
            </Button>
          </div>
        </div>
      </details>
    </li>
  )
}

/** The paper's note: saved when the field loses focus. Birth numbers are refused here too. */
function NoteField({ item }: { item: TaxItem }) {
  const [value, setValue] = useState(item.note)
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  const id = `note-${item.id}`

  function save() {
    const note = value.trim()
    if (note === item.note) return
    if (looksLikeBirthNumber(note)) return setError(BIRTH_NUMBER_MESSAGE)
    setError(null)
    start(async () => {
      const result = await safeAction(() => updateItem({ id: item.id, note }))
      if (!result.ok) setError(result.error)
    })
  }

  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-small text-muted-foreground">
        Note
      </label>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        maxLength={1000}
        rows={2}
        placeholder="Asked payroll on 10 Jan, comes by post…"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error && (
        <p id={`${id}-error`} className="text-caption text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function AddPaperDialog({
  open,
  onOpenChange,
  addable,
  pending,
  onAdd,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  addable: Suggestion[]
  pending: boolean
  onAdd: (kind: string, title?: string) => void
}) {
  const [title, setTitle] = useState("")
  const [error, setError] = useState<string | null>(null)

  function submit(e: FormEvent) {
    e.preventDefault()
    const name = title.trim()
    if (!name) return setError("Give it a name, e.g. Rent contract.")
    if (looksLikeBirthNumber(name)) return setError(BIRTH_NUMBER_MESSAGE)
    setError(null)
    onAdd("custom", name)
    setTitle("")
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_minmax(0,1fr)_auto] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a paper</DialogTitle>
          <DialogDescription>Pick a usual one, or name your own. Another employer&apos;s Potvrzení can be added once per employer.</DialogDescription>
        </DialogHeader>
        <ul className="grid min-h-0 gap-0.5 overflow-y-auto" aria-busy={pending}>
          {addable.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={pending}
                onClick={() => onAdd(p.id)}
                className="flex min-h-11 w-full items-start gap-2.5 rounded-lg px-2 py-2 text-left outline-none hover:bg-track focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Plus className="mt-0.5 size-4 shrink-0 text-text-accent" />
                <span className="grid min-w-0 flex-1">
                  <span className="text-body">{p.title}</span>
                  <span className="text-caption text-muted-foreground">{p.czech}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <form onSubmit={submit} className="grid gap-1.5">
          <label htmlFor="tax-custom-paper" className="text-small text-muted-foreground">
            Or your own
          </label>
          <div className="flex gap-2">
            <Input
              id="tax-custom-paper"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={120}
              placeholder="Rent contract"
              autoComplete="off"
              className="h-11 md:h-9"
              aria-invalid={error ? true : undefined}
            />
            <Button type="submit" disabled={pending} className="h-11 md:h-9">
              Add
            </Button>
          </div>
          {error && <p className="text-caption text-destructive">{error}</p>}
        </form>
      </DialogContent>
    </Dialog>
  )
}

function FilePicker({ item, onClose }: { item: TaxItem | null; onClose: () => void }) {
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<PickableFile[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const [adding, startAdding] = useTransition()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const open = item !== null
  const chosen = new Set([...(item?.files.map((f) => f.id) ?? []), ...picked])

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(
      () =>
        start(async () => {
          const result = await safeAction(() => searchFiles({ query }))
          if (!result.ok) return setError(result.error)
          setError(null)
          setResults(result.value)
        }),
      query ? 250 : 0,
    )
    return () => clearTimeout(timer)
  }, [open, query])

  function pick(file: PickableFile) {
    if (!item || chosen.has(file.id)) return
    setPicked((s) => new Set(s).add(file.id))
    startAdding(async () => {
      const result = await safeAction(() => attachFiles({ id: item.id, fileIds: [file.id] }))
      if (!result.ok) {
        toast.error(result.error)
        setPicked((s) => {
          const next = new Set(s)
          next.delete(file.id)
          return next
        })
      }
    })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setPicked(new Set())
          onClose()
        }
      }}
    >
      <DialogContent className="glass glass-menu grid max-h-[85svh] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-3 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose from Files</DialogTitle>
          <DialogDescription>Tap files to attach them to “{item?.title}”. They stay where they are in Files.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <label htmlFor="tax-file-search" className="sr-only">
            Search files
          </label>
          <Input
            id="tax-file-search"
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
            <ul className="grid gap-0.5">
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
                        <span className="text-caption truncate text-muted-foreground">{[file.folderName, formatBytes(file.size)].filter(Boolean).join(" · ")}</span>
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
          <Button
            type="button"
            onClick={() => {
              setPicked(new Set())
              onClose()
            }}
            className="h-11 md:h-9"
          >
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
