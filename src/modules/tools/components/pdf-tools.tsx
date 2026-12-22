"use client"

import { useEffect, useId, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode, type Ref } from "react"
import { ArrowClockwise as ArrowClockwiseIcon } from "@phosphor-icons/react/ssr"
import type { PDFDocument } from "pdf-lib"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Download,
  FilePdf,
  Loader2Icon,
  ShieldCheck,
  Trash2,
  TriangleAlertIcon,
  Upload,
  X,
} from "@/components/icons"
import { scrollBehavior } from "@/components/motion"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  everyPage,
  formatBytes,
  LARGE_FILE_BYTES,
  looksLikePdf,
  mergedFileName,
  movePage,
  moveItem,
  outputStem,
  pagesFileName,
  pagesForFile,
  parsePageRanges,
  rangePositions,
  removePages,
  rotatePages,
  selectedPositions,
  uniqueNames,
  type PageItem,
  type PageRange,
} from "../lib/pdf"
import { ResultPanel, SectionLabel } from "./fields"
import { PdfThumbnail, ThumbnailRenderer } from "./pdf-thumbnail"

type SourceFile = { id: string; name: string; size: number; pageCount: number }
type Output = { name: string; url: string; size: number }
type SplitMode = "every" | "ranges"

/** A drag carrying pages around the grid, told apart from files dragged in from the desktop. */
const PAGE_DRAG_TYPE = "application/x-anwar-os-pdf-page"

let nextFileId = 0

function RotateIcon({ className }: { className?: string }) {
  return <ArrowClockwiseIcon weight="bold" aria-hidden className={className} />
}

function isPdfFile(file: File) {
  return file.type === "application/pdf" || /\.pdf$/i.test(file.name)
}

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer.types).includes("Files")
}

function startDownload(url: string, name: string) {
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.rel = "noopener"
  document.body.append(link)
  link.click()
  link.remove()
}

/** Mouse or trackpad: page dragging is offered only there, so a long press on a phone never starts a drag. */
const FINE_POINTER = "(pointer: fine)"
function subscribePointer(onChange: () => void) {
  const query = window.matchMedia(FINE_POINTER)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}
function useFinePointer() {
  return useSyncExternalStore(subscribePointer, () => window.matchMedia(FINE_POINTER).matches, () => false)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function PdfTools() {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const outputsRef = useRef<HTMLElement>(null)
  /** Parsed pdf-lib documents by file id: read in event handlers only, never while rendering. */
  const docsRef = useRef(new Map<string, PDFDocument>())
  const [renderer] = useState(() => new ThumbnailRenderer())
  const finePointer = useFinePointer()

  const [files, setFiles] = useState<SourceFile[]>([])
  const [pages, setPages] = useState<PageItem[]>([])
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [problems, setProblems] = useState<string[]>([])
  const [reading, setReading] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [outputs, setOutputs] = useState<Output[]>([])
  const [status, setStatus] = useState("")
  const [splitMode, setSplitMode] = useState<SplitMode>("every")
  const [rangeText, setRangeText] = useState("")
  const [fileDragOver, setFileDragOver] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dropId, setDropId] = useState<string | null>(null)

  // Thumbnails and pdf.js documents go when the tool does.
  useEffect(() => () => renderer.release(), [renderer])
  // Output files live until they're replaced, cleared or the page closes.
  useEffect(() => () => outputs.forEach((o) => URL.revokeObjectURL(o.url)), [outputs])
  // New files show in the panel; on a phone that's above the list, out of view after the sticky bar's Merge.
  useEffect(() => {
    if (outputs.length) outputsRef.current?.scrollIntoView({ block: "nearest", behavior: scrollBehavior() })
  }, [outputs])

  const fileNames = new Map(files.map((f) => [f.id, f.name]))
  const multipleFiles = files.length > 1
  const positions = selectedPositions(pages, selected)
  const working = busy !== null || reading !== null
  const totalSize = files.reduce((sum, f) => sum + f.size, 0)

  async function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list)
    if (incoming.length === 0) return
    const found: string[] = []
    const { openPdf } = await import("../lib/pdf-build")
    let added = 0
    // One at a time: a few large PDFs at once could exhaust a phone's memory.
    for (const file of incoming) {
      if (!isPdfFile(file)) {
        found.push(`${file.name}: not a PDF. Only .pdf files can be added.`)
        continue
      }
      setReading(file.name)
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (!looksLikePdf(bytes)) {
          found.push(`${file.name}: it doesn't look like a valid PDF, or it's damaged.`)
          continue
        }
        const opened = await openPdf(bytes)
        if (!opened.ok) {
          found.push(`${file.name}: ${opened.message}`)
          continue
        }
        const id = `f${++nextFileId}`
        docsRef.current.set(id, opened.doc)
        renderer.register(id, bytes)
        setFiles((prev) => [...prev, { id, name: file.name, size: file.size, pageCount: opened.pageCount }])
        setPages((prev) => [...prev, ...pagesForFile(id, opened.pageCount)])
        added++
      } catch {
        found.push(`${file.name}: couldn't be read. If it's very large, the browser may have run out of memory.`)
      }
    }
    setReading(null)
    setProblems((prev) => [...prev, ...found])
    if (added) setStatus(`Added ${plural(added, "file")}.`)
  }

  function removeFile(id: string) {
    const file = files.find((f) => f.id === id)
    docsRef.current.delete(id)
    renderer.drop(id)
    setFiles((prev) => prev.filter((f) => f.id !== id))
    setPages((prev) => prev.filter((p) => p.fileId !== id))
    setSelected((prev) => new Set([...prev].filter((key) => !key.startsWith(`${id}:`))))
    if (file) setStatus(`Removed ${file.name}.`)
  }

  function clearAll() {
    for (const f of files) renderer.drop(f.id)
    docsRef.current.clear()
    setFiles([])
    setPages([])
    setSelected(new Set())
    setProblems([])
    setOutputs([])
    setStatus("Cleared. Add PDFs to start again.")
  }

  function resetPages() {
    setPages(files.flatMap((f) => pagesForFile(f.id, f.pageCount)))
    setSelected(new Set())
    setStatus("All pages are back in their original order, unrotated.")
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }

  function move(id: string, delta: number) {
    const from = pages.findIndex((p) => p.id === id)
    const next = movePage(pages, id, delta)
    const to = next.findIndex((p) => p.id === id)
    setPages(next)
    if (from !== to) setStatus(`Page moved to position ${to + 1} of ${pages.length}.`)
  }

  function rotateIds(ids: ReadonlySet<string>) {
    setPages((prev) => rotatePages(prev, ids))
    setStatus(ids.size === 1 ? "Page rotated 90° clockwise." : `${plural(ids.size, "page")} rotated 90° clockwise.`)
  }

  function deleteIds(ids: ReadonlySet<string>) {
    setPages((prev) => removePages(prev, ids))
    setSelected((prev) => new Set([...prev].filter((id) => !ids.has(id))))
    setStatus(ids.size === 1 ? "Page deleted." : `${plural(ids.size, "page")} deleted.`)
  }

  /** Builds each output with pdf-lib; a single file downloads straight away, several are listed to save. */
  async function produce(label: string, jobs: { name: string; pages: PageItem[] }[]) {
    if (jobs.length === 0 || working) return
    setBusy(label)
    setStatus(`${label}…`)
    try {
      const { buildPdf } = await import("../lib/pdf-build")
      const names = uniqueNames(jobs.map((j) => j.name))
      const made: Output[] = []
      for (const [i, job] of jobs.entries()) {
        const bytes = await buildPdf(
          job.pages.map((p) => {
            const doc = docsRef.current.get(p.fileId)
            if (!doc) throw new Error("missing source")
            return { doc, index: p.index, rotation: p.rotation }
          }),
        )
        const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" })
        made.push({ name: names[i], url: URL.createObjectURL(blob), size: blob.size })
      }
      setOutputs(made)
      if (made.length === 1) startDownload(made[0].url, made[0].name)
      setStatus(made.length === 1 ? `${made[0].name} is ready.` : `${made.length} files are ready to download.`)
    } catch {
      setProblems((prev) => [
        ...prev,
        "Couldn't build the PDF. One of the files may be damaged, or the browser ran out of memory.",
      ])
      setStatus("")
    } finally {
      setBusy(null)
    }
  }

  function merge() {
    void produce("Merging", [{ name: mergedFileName(pages, fileNames), pages }])
  }

  function extract() {
    const chosen = pages.filter((p) => selected.has(p.id))
    void produce("Extracting", [{ name: pagesFileName(outputStem(pages, fileNames), positions), pages: chosen }])
  }

  const rangeParse = splitMode === "ranges" && rangeText.trim() ? parsePageRanges(rangeText, pages.length) : null
  const splitRanges: PageRange[] =
    splitMode === "every" ? everyPage(pages.length) : rangeParse?.ok ? rangeParse.ranges : []

  function split() {
    const stem = outputStem(pages, fileNames)
    void produce(
      "Splitting",
      splitRanges.map((range) => {
        const at = rangePositions(range)
        return { name: pagesFileName(stem, at), pages: at.map((n) => pages[n - 1]) }
      }),
    )
  }

  async function downloadAll() {
    for (const [i, o] of outputs.entries()) {
      if (i) await new Promise((resolve) => setTimeout(resolve, 400))
      startDownload(o.url, o.name)
    }
  }

  // Drag and drop: PDFs from the desktop anywhere on the tool; pages within the grid.
  function onFileDragOver(event: DragEvent) {
    if (!hasFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
    setFileDragOver(true)
  }
  function onFileDrop(event: DragEvent) {
    if (!hasFiles(event)) return
    event.preventDefault()
    setFileDragOver(false)
    void addFiles(event.dataTransfer.files)
  }
  function onPageDrop(targetId: string) {
    if (!dragId || dragId === targetId) return
    const from = pages.findIndex((p) => p.id === dragId)
    const to = pages.findIndex((p) => p.id === targetId)
    setPages(moveItem(pages, from, to))
    setStatus(`Page moved to position ${to + 1} of ${pages.length}.`)
  }

  return (
    <div
      className="grid grid-cols-1 gap-6"
      onDragOver={onFileDragOver}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDragOver(false)
      }}
      onDrop={onFileDrop}
    >
      <p className="sr-only" role="status" aria-live="polite">
        {status}
      </p>

      <div className="flex items-start gap-3 glass rounded-xl p-4">
        <ShieldCheck className="mt-0.5 size-5 shrink-0 text-text-accent" />
        <p className="text-sm text-muted-foreground">
          <strong className="font-semibold text-foreground">Files never leave your device.</strong> PDFs are read and
          rebuilt right here in your browser; nothing is uploaded.
        </p>
      </div>

      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        className="sr-only"
        tabIndex={-1}
        onChange={(event) => {
          const list = event.target.files
          if (list) void addFiles(Array.from(list))
          event.target.value = ""
        }}
      />

      {files.length === 0 ? (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={reading !== null}
          className={cn(
            "grid min-h-48 place-items-center gap-3 rounded-xl border-2 border-dashed border-border p-6 text-center transition-colors outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50",
            fileDragOver && "border-primary bg-muted/60",
          )}
        >
          <span className="grid justify-items-center gap-2">
            {reading ? (
              <Loader2Icon className="size-8 animate-spin text-muted-foreground" />
            ) : (
              <Upload className="size-8 text-muted-foreground" />
            )}
            <span className="text-base font-medium">{reading ? `Reading ${reading}…` : "Choose PDFs"}</span>
            <span className="text-sm text-muted-foreground">
              {reading ? (
                "Large files take a moment."
              ) : (
                <>
                  <span className="pointer-coarse:hidden">or drop them here. </span>Add as many as you like.
                </>
              )}
            </span>
          </span>
        </button>
      ) : (
        <FileList
          files={files}
          totalSize={totalSize}
          reading={reading}
          dragOver={fileDragOver}
          disabled={working}
          onAdd={() => inputRef.current?.click()}
          onRemove={removeFile}
          onClear={clearAll}
        />
      )}

      {problems.length > 0 && (
        <div role="alert" className="grid grid-cols-1 gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-4">
          <div className="flex items-start justify-between gap-2">
            <p className="flex items-center gap-2 text-sm font-medium text-destructive">
              <TriangleAlertIcon className="size-4 shrink-0" />
              {problems.length === 1 ? "Something went wrong" : `${problems.length} problems`}
            </p>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mt-1 -mr-1 max-sm:size-11"
              aria-label="Dismiss"
              onClick={() => setProblems([])}
            >
              <X />
            </Button>
          </div>
          <ul className="grid grid-cols-1 gap-1 text-sm [overflow-wrap:anywhere]">
            {problems.map((problem, i) => (
              <li key={i}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      {files.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_19rem] lg:items-start">
          <ResultPanel label="Output" className="grid-cols-1 lg:sticky lg:top-6 lg:order-last">
            <Actions
              pageCount={pages.length}
              selectedCount={positions.length}
              busy={busy}
              disabled={working}
              splitMode={splitMode}
              onSplitMode={setSplitMode}
              rangeText={rangeText}
              onRangeText={setRangeText}
              rangeError={rangeParse && !rangeParse.ok ? rangeParse.error : undefined}
              splitCount={splitRanges.length}
              onMerge={merge}
              onExtract={extract}
              onSplit={split}
            />
            {outputs.length > 0 && <Outputs ref={outputsRef} outputs={outputs} onDownloadAll={downloadAll} />}
          </ResultPanel>

          <section aria-labelledby="pdf-pages-heading" className="grid grid-cols-1 content-start gap-3">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <SectionLabel id="pdf-pages-heading">
                {pages.length === 0
                  ? "No pages left"
                  : `${plural(pages.length, "page")}${positions.length ? ` · ${positions.length} selected` : ""}`}
              </SectionLabel>
              <div className="-mr-1.5 flex flex-wrap items-center">
                {pages.length > 0 && (
                  <LinkButton
                    onClick={() =>
                      setSelected(positions.length === pages.length ? new Set() : new Set(pages.map((p) => p.id)))
                    }
                  >
                    {positions.length === pages.length ? "Select none" : "Select all"}
                  </LinkButton>
                )}
                <LinkButton onClick={resetPages}>Reset pages</LinkButton>
              </div>
            </div>

            {positions.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" className="max-sm:h-11" onClick={() => rotateIds(selected)}>
                  <RotateIcon />
                  Rotate selected
                </Button>
                <Button variant="destructive" className="max-sm:h-11" onClick={() => deleteIds(selected)}>
                  <Trash2 />
                  Delete selected
                </Button>
                <Button variant="ghost" className="max-sm:h-11" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
              </div>
            )}

            {pages.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Every page is deleted. Use Reset pages to bring them back, or add more PDFs.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Tap a page to select it. Move pages with the arrows
                  {finePointer && " or by dragging them"}.
                </p>
                <ol className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:gap-3">
                  {pages.map((page, i) => (
                    <PageCard
                      key={page.id}
                      page={page}
                      position={i + 1}
                      total={pages.length}
                      fileName={multipleFiles ? fileNames.get(page.fileId) : undefined}
                      selected={selected.has(page.id)}
                      dragging={dragId === page.id}
                      dropTarget={dropId === page.id && dragId !== page.id}
                      renderer={renderer}
                      draggable={finePointer}
                      onToggle={() => toggle(page.id)}
                      onMove={(delta) => move(page.id, delta)}
                      onRotate={() => rotateIds(new Set([page.id]))}
                      onDelete={() => deleteIds(new Set([page.id]))}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move"
                        event.dataTransfer.setData(PAGE_DRAG_TYPE, page.id)
                        // Firefox only starts a drag that carries some data it knows.
                        event.dataTransfer.setData("text/plain", `Page ${i + 1}`)
                        setDragId(page.id)
                      }}
                      onDragOver={(event) => {
                        if (!dragId || hasFiles(event)) return
                        event.preventDefault()
                        event.dataTransfer.dropEffect = "move"
                        if (dropId !== page.id) setDropId(page.id)
                      }}
                      onDrop={(event) => {
                        if (!dragId || hasFiles(event)) return
                        event.preventDefault()
                        onPageDrop(page.id)
                        setDragId(null)
                        setDropId(null)
                      }}
                      onDragEnd={() => {
                        setDragId(null)
                        setDropId(null)
                      }}
                    />
                  ))}
                </ol>
              </>
            )}

            {pages.length > 0 && (
              <PhoneActionBar
                pageCount={pages.length}
                selectedCount={positions.length}
                busy={busy}
                disabled={working}
                onMerge={merge}
                onExtract={extract}
              />
            )}
          </section>
        </div>
      )}
    </div>
  )
}

/**
 * Phones only: Merge and Extract stay in reach while scrolling a long page
 * list. Sticky at the end of the list, so it never hides the last page; it
 * sits above the app's tab bar and the home indicator (--toast-bottom already
 * adds both, plus a 1rem gap this bar doesn't need).
 */
function PhoneActionBar({
  pageCount,
  selectedCount,
  busy,
  disabled,
  onMerge,
  onExtract,
}: {
  pageCount: number
  selectedCount: number
  busy: string | null
  disabled: boolean
  onMerge: () => void
  onExtract: () => void
}) {
  return (
    <div className="sticky bottom-[calc(var(--toast-bottom)-1rem)] z-10 flex gap-2 glass rounded-xl p-2 sm:hidden">
      <Button className="h-11 min-w-0 flex-1" onClick={onMerge} disabled={disabled}>
        {busy === "Merging" ? <Loader2Icon className="animate-spin" /> : <Download />}
        <span className="truncate">Merge {plural(pageCount, "page")}</span>
      </Button>
      {selectedCount > 0 && (
        <Button variant="outline" className="h-11 min-w-0 flex-1" onClick={onExtract} disabled={disabled}>
          {busy === "Extracting" ? <Loader2Icon className="animate-spin" /> : <FilePdf />}
          <span className="truncate">Extract {selectedCount}</span>
        </Button>
      )}
    </div>
  )
}

function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-11 items-center rounded-md px-1.5 text-xs text-text-accent outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-7"
    >
      {children}
    </button>
  )
}

function FileList({
  files,
  totalSize,
  reading,
  dragOver,
  disabled,
  onAdd,
  onRemove,
  onClear,
}: {
  files: SourceFile[]
  totalSize: number
  reading: string | null
  dragOver: boolean
  disabled: boolean
  onAdd: () => void
  onRemove: (id: string) => void
  onClear: () => void
}) {
  const large = files.some((f) => f.size > LARGE_FILE_BYTES) || totalSize > 2 * LARGE_FILE_BYTES
  return (
    <section
      aria-labelledby="pdf-files-heading"
      className={cn(
        "grid grid-cols-1 gap-3 rounded-xl border border-border p-3 transition-colors sm:p-4",
        dragOver && "border-dashed border-primary bg-muted/60",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel id="pdf-files-heading">
          {plural(files.length, "file")} · {formatBytes(totalSize)}
        </SectionLabel>
        <div className="flex gap-2">
          <Button variant="outline" className="max-sm:h-11" onClick={onAdd} disabled={reading !== null}>
            {reading ? <Loader2Icon className="animate-spin" /> : <Upload />}
            Add PDFs
          </Button>
          <Button variant="ghost" className="max-sm:h-11" onClick={onClear} disabled={disabled}>
            Remove all
          </Button>
        </div>
      </div>
      <ul className="grid grid-cols-1 gap-1">
        {files.map((file) => (
          <li key={file.id} className="flex items-center gap-2">
            <FilePdf className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>
              {file.name}
            </span>
            <span
              className={cn(
                "shrink-0 text-xs tabular text-muted-foreground",
                file.size > LARGE_FILE_BYTES && "font-medium text-destructive",
              )}
            >
              {plural(file.pageCount, "page")} · {formatBytes(file.size)}
            </span>
            <Button
              variant="ghost"
              size="icon-sm"
              className="max-sm:size-11"
              aria-label={`Remove ${file.name}`}
              onClick={() => onRemove(file.id)}
              disabled={disabled}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
      {reading && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2Icon className="size-3.5 animate-spin" />
          Reading {reading}…
        </p>
      )}
      {large && (
        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <TriangleAlertIcon className="mt-px size-3.5 shrink-0 text-destructive" />
          Large files (over 100 MB) work, but slowly, and a phone may run out of memory. Close other tabs if the page
          stalls.
        </p>
      )}
    </section>
  )
}

function PageCard({
  page,
  position,
  total,
  fileName,
  selected,
  dragging,
  dropTarget,
  renderer,
  draggable,
  onToggle,
  onMove,
  onRotate,
  onDelete,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  page: PageItem
  position: number
  total: number
  fileName?: string
  selected: boolean
  dragging: boolean
  dropTarget: boolean
  renderer: ThumbnailRenderer
  draggable: boolean
  onToggle: () => void
  onMove: (delta: number) => void
  onRotate: () => void
  onDelete: () => void
  onDragStart: (event: DragEvent) => void
  onDragOver: (event: DragEvent) => void
  onDrop: (event: DragEvent) => void
  onDragEnd: () => void
}) {
  const label = `Page ${position}`
  const source = `${fileName ? `${fileName}, ` : ""}page ${page.index + 1}${page.rotation ? `, rotated ${page.rotation}°` : ""}`
  const iconButton = "size-11 sm:size-8"
  return (
    <li
      draggable={draggable || undefined}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={cn(
        "relative flex items-center gap-3 rounded-xl border border-border bg-card p-2 transition-[box-shadow,opacity] sm:flex-col sm:items-stretch sm:gap-2",
        draggable && "cursor-grab active:cursor-grabbing",
        selected && "border-primary ring-2 ring-primary/40",
        dragging && "opacity-40",
        dropTarget && "ring-2 ring-primary",
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={selected}
        aria-label={`${label} (${source})`}
        className="relative w-16 shrink-0 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:w-full"
      >
        <PdfThumbnail renderer={renderer} fileId={page.fileId} index={page.index} rotation={page.rotation} />
        <span
          aria-hidden
          className={cn(
            "absolute top-1 left-1 flex size-5 items-center justify-center rounded-full border text-[0.65rem] font-semibold",
            selected
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-background/90 text-transparent",
          )}
        >
          ✓
        </span>
      </button>
      <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
        <div className="min-w-0 leading-tight">
          <p className="text-sm font-medium tabular">{label}</p>
          <p className="truncate text-xs text-muted-foreground" title={source}>
            {fileName ? `${fileName} · ` : ""}p. {page.index + 1}
            {page.rotation ? ` · ${page.rotation}°` : ""}
          </p>
        </div>
        <div className="flex gap-1 sm:justify-between sm:gap-0">
          <Button
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label={`Move ${label.toLowerCase()} earlier`}
            disabled={position === 1}
            onClick={() => onMove(-1)}
          >
            <ArrowUp className="sm:hidden" />
            <ArrowLeft className="max-sm:hidden" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label={`Move ${label.toLowerCase()} later`}
            disabled={position === total}
            onClick={() => onMove(1)}
          >
            <ArrowDown className="sm:hidden" />
            <ArrowRight className="max-sm:hidden" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={iconButton}
            aria-label={`Rotate ${label.toLowerCase()} 90° clockwise`}
            onClick={onRotate}
          >
            <RotateIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className={cn(iconButton, "hover:text-destructive")}
            aria-label={`Delete ${label.toLowerCase()}`}
            onClick={onDelete}
          >
            <Trash2 />
          </Button>
        </div>
      </div>
    </li>
  )
}

function Actions({
  pageCount,
  selectedCount,
  busy,
  disabled,
  splitMode,
  onSplitMode,
  rangeText,
  onRangeText,
  rangeError,
  splitCount,
  onMerge,
  onExtract,
  onSplit,
}: {
  pageCount: number
  selectedCount: number
  busy: string | null
  disabled: boolean
  splitMode: SplitMode
  onSplitMode: (mode: SplitMode) => void
  rangeText: string
  onRangeText: (text: string) => void
  rangeError?: string
  splitCount: number
  onMerge: () => void
  onExtract: () => void
  onSplit: () => void
}) {
  const rangeId = useId()
  const none = pageCount === 0
  const spin = (label: string) => busy === label && <Loader2Icon className="animate-spin" />
  return (
    <div className="grid grid-cols-1 gap-5">
      <div className="grid gap-2">
        <Button size="lg" className="w-full max-sm:h-11" onClick={onMerge} disabled={disabled || none}>
          {spin("Merging") || <Download />}
          {none ? "Merge & download" : `Merge & download (${plural(pageCount, "page")})`}
        </Button>
        <p className="text-xs text-muted-foreground">Every page, in the order shown, as one PDF.</p>
      </div>

      <div className="grid gap-2">
        <Button
          variant="outline"
          size="lg"
          className="w-full max-sm:h-11"
          onClick={onExtract}
          disabled={disabled || selectedCount === 0}
        >
          {spin("Extracting") || <FilePdf />}
          {selectedCount ? `Extract ${plural(selectedCount, "selected page")}` : "Extract selected"}
        </Button>
        <p className="text-xs text-muted-foreground">
          {selectedCount ? "Just the selected pages, as a new PDF." : "Select pages to save them as a new PDF."}
        </p>
      </div>

      <fieldset className="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-4" disabled={disabled || none}>
        <legend className="sr-only">Split</legend>
        <SectionLabel>Split</SectionLabel>
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1" role="radiogroup" aria-label="Split mode">
          {(
            [
              ["every", "Every page"],
              ["ranges", "Page ranges"],
            ] as const
          ).map(([mode, text]) => (
            <button
              key={mode}
              type="button"
              role="radio"
              aria-checked={splitMode === mode}
              onClick={() => onSplitMode(mode)}
              className={cn(
                "min-h-11 rounded-md px-2 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-8",
                splitMode === mode ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {text}
            </button>
          ))}
        </div>
        {splitMode === "ranges" && (
          <div className="grid gap-1.5">
            <label htmlFor={rangeId} className="text-sm font-medium">
              Ranges
            </label>
            <Input
              id={rangeId}
              value={rangeText}
              onChange={(event) => onRangeText(event.target.value)}
              placeholder="1-3, 5, 8-"
              inputMode="text"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={rangeError ? true : undefined}
              aria-describedby={`${rangeId}-hint`}
              className="tabular max-md:text-base"
            />
            <p id={`${rangeId}-hint`} className={cn("text-xs", rangeError ? "text-destructive" : "text-muted-foreground")}>
              {rangeError ??
                "Each range becomes its own file. Numbers follow the page order shown; 8- runs to the end."}
            </p>
          </div>
        )}
        <Button variant="outline" size="lg" className="w-full max-sm:h-11" onClick={onSplit} disabled={splitCount === 0}>
          {spin("Splitting")}
          {splitCount ? `Split into ${plural(splitCount, "file")}` : "Split"}
        </Button>
      </fieldset>
    </div>
  )
}

function Outputs({
  ref,
  outputs,
  onDownloadAll,
}: {
  ref: Ref<HTMLElement>
  outputs: Output[]
  onDownloadAll: () => void
}) {
  return (
    <section ref={ref} aria-labelledby="pdf-outputs-heading" className="grid grid-cols-1 gap-2 border-t border-border pt-4">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel id="pdf-outputs-heading">Ready</SectionLabel>
        {outputs.length > 1 && (
          <Button variant="ghost" size="sm" className="pointer-coarse:hidden" onClick={onDownloadAll}>
            <Download />
            Download all
          </Button>
        )}
      </div>
      <ul className="grid grid-cols-1">
        {outputs.map((o) => (
          <li key={o.url}>
            <a
              href={o.url}
              download={o.name}
              className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 md:min-h-9"
            >
              <Download className="size-4 shrink-0 text-text-accent" />
              <span className="min-w-0 flex-1 truncate">{o.name}</span>
              <span className="shrink-0 text-xs tabular text-muted-foreground">{formatBytes(o.size)}</span>
            </a>
          </li>
        ))}
      </ul>
      {outputs.length > 1 && (
        <p className="text-xs text-muted-foreground">
          <span className="pointer-coarse:hidden">Browsers may ask once to allow several downloads. </span>
          <span className="pointer-fine:hidden">Tap each file to save it.</span>
        </p>
      )}
    </section>
  )
}
