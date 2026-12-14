"use client"

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type DragEvent } from "react"
import { toast } from "sonner"
import { Copy, Download, FileSvg, Loader2Icon, RotateCcw, X } from "@/components/icons"
import { Toggle } from "@/components/editor-fields"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { formatBytes, formatSavings, savingsPercent, uniqueFileNames } from "../lib/image"
import {
  cssBackground,
  DEFAULT_OPTIONS,
  isSvgFile,
  minName,
  parseOptions,
  PRECISION,
  svgDataUri,
  TOGGLES,
  type OptimizeResult,
  type SvgOptions,
} from "../lib/svg"
import { ResultPanel, SectionLabel } from "./fields"
import { optimizeInBackground, releaseOptimizer } from "./svg-optimize-client"

type Item = { id: number; name: string; source: string }
/** The last optimization of an item, with the exact input and options it was made from. */
type Done = { input: string; key: string; result: OptimizeResult }

const MAX_BYTES = 10_000_000
const TYPING_DELAY_MS = 250

const EXAMPLE = `<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<!-- Created with Inkscape (http://www.inkscape.org/) -->
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="120.000000" height="120.000000" viewBox="0 0 120 120" version="1.1" id="svg1" inkscape:version="1.3">
  <metadata id="metadata1">Made for the SVG optimizer example</metadata>
  <defs id="defs1">
    <linearGradient id="sunGradient" x1="0.000000" y1="0.000000" x2="0.000000" y2="1.000000">
      <stop offset="0.000000" style="stop-color:#ffcc33;stop-opacity:1.000000" />
      <stop offset="1.000000" style="stop-color:#ff8800;stop-opacity:1.000000" />
    </linearGradient>
    <linearGradient id="unusedGradient"><stop offset="0" stop-color="#000000" /></linearGradient>
  </defs>
  <g id="layer1" inkscape:label="Layer 1">
    <rect x="0.000000" y="0.000000" width="120.000000" height="120.000000" rx="24.000000" ry="24.000000" fill="#1e2a5a" id="rect1" />
    <circle cx="60.000000" cy="52.500000" r="26.250000" fill="url(#sunGradient)" id="circle1" />
    <rect x="18.000000" y="84.000000" width="84.000000" height="6.000000" rx="3.000000" fill="#ffffff" fill-opacity="0.850000" id="rect2" />
    <rect x="30.000000" y="96.000000" width="60.000000" height="6.000000" rx="3.000000" fill="#ffffff" fill-opacity="0.550000" id="rect3" />
    <rect x="0" y="0" width="10" height="10" fill="#ff0000" style="display:none" id="hidden1" />
  </g>
</svg>
`

/* Options live in localStorage as an external store: read during render (cached by the raw string, so snapshots are stable). */
const OPTIONS_KEY = "anwar-os:tools:svg-optimizer:options"
const optionListeners = new Set<() => void>()
let memoryOptions: string | null = null
let lastOptions: { raw: string | null; value: SvgOptions } | null = null

function readOptions(): SvgOptions {
  let raw: string | null
  try {
    raw = localStorage.getItem(OPTIONS_KEY)
  } catch {
    raw = memoryOptions
  }
  if (!lastOptions || lastOptions.raw !== raw) {
    let parsed: unknown = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {}
    lastOptions = { raw, value: parseOptions(parsed) }
  }
  return lastOptions.value
}
function writeOptions(options: SvgOptions) {
  const raw = JSON.stringify(options)
  try {
    localStorage.setItem(OPTIONS_KEY, raw)
  } catch {
    memoryOptions = raw // private mode: remembered for this visit only
  }
  for (const l of optionListeners) l()
}
function subscribeOptions(onChange: () => void) {
  optionListeners.add(onChange)
  window.addEventListener("storage", onChange)
  return () => {
    optionListeners.delete(onChange)
    window.removeEventListener("storage", onChange)
  }
}
const serverOptions = () => DEFAULT_OPTIONS

const pointerFine = "(pointer: fine)"
function subscribePointer(onChange: () => void) {
  const mq = window.matchMedia(pointerFine)
  mq.addEventListener("change", onChange)
  return () => mq.removeEventListener("change", onChange)
}
const usePointerFine = () => useSyncExternalStore(subscribePointer, () => window.matchMedia(pointerFine).matches, () => false)

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(`${what} copied`)
  } catch {
    toast.error("Couldn't copy. Select it and copy by hand.")
  }
}

function downloadSvg(markup: string, name: string) {
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.rel = "noopener"
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/**
 * Shows markup in an <img> through a blob: URL. Images never run scripts or
 * event handlers, so untrusted SVG is safe there (it's never put into the page
 * DOM). The URL is made and revoked in the effect, so each one lives exactly as
 * long as the image shows it.
 */
function SvgImage({ markup, alt }: { markup: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null)
  useEffect(() => {
    const img = ref.current
    if (!img) return
    const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }))
    img.src = url
    return () => {
      img.removeAttribute("src")
      URL.revokeObjectURL(url)
    }
  }, [markup])
  // eslint-disable-next-line @next/next/no-img-element -- a local blob: URL; next/image has nothing to optimize
  return <img ref={ref} alt={alt} decoding="async" className="size-full object-contain" />
}

const BUTTON = "h-11 px-4 text-base md:h-8 md:px-2.5 md:text-sm"

export function SvgOptimizer() {
  const uid = useId()
  const options = useSyncExternalStore(subscribeOptions, readOptions, serverOptions)
  const optionsKey = JSON.stringify(options)
  const fine = usePointerFine()

  const [items, setItems] = useState<Item[]>([{ id: 1, name: "", source: "" }])
  const [selectedId, setSelectedId] = useState(1)
  const [done, setDoneState] = useState<Record<number, Done>>({})
  // The queue below reads finished runs from a ref, so a finished run doesn't restart it.
  const doneRef = useRef<Record<number, Done>>({})
  const setDone = (next: Record<number, Done>) => {
    doneRef.current = next
    setDoneState(next)
  }
  const [rejected, setRejected] = useState<string[]>([])
  const [dragOver, setDragOver] = useState(false)
  const nextId = useRef(2)
  const dragDepth = useRef(0)
  const fileInput = useRef<HTMLInputElement>(null)

  const selected = items.find((i) => i.id === selectedId) ?? items[0]!
  const names = useMemo(() => uniqueFileNames(items.map((i) => minName(i.name))), [items])

  const setOptions = (change: Partial<SvgOptions>) => writeOptions({ ...options, ...change })

  // Optimize every item whose input or options changed since its last run, one at a
  // time, after a short pause so typing doesn't queue a run per keystroke.
  useEffect(() => {
    let cancelled = false
    const stale = items.filter((i) => {
      const d = doneRef.current[i.id]
      return i.source.trim() !== "" && (!d || d.input !== i.source || d.key !== optionsKey)
    })
    if (stale.length === 0) return
    const timer = setTimeout(async () => {
      for (const item of stale) {
        if (cancelled) return
        const result = await optimizeInBackground(item.source, options, item.name || "image.svg")
        if (cancelled) return
        doneRef.current = { ...doneRef.current, [item.id]: { input: item.source, key: optionsKey, result } }
        setDoneState(doneRef.current)
      }
    }, TYPING_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [items, options, optionsKey])

  useEffect(() => () => releaseOptimizer(), [])

  async function addFiles(list: FileList | File[]) {
    const files = [...list]
    const bad: string[] = []
    const added: Item[] = []
    for (const file of files) {
      if (!isSvgFile(file)) {
        bad.push(`${file.name}: not an SVG`)
        continue
      }
      if (file.size > MAX_BYTES) {
        bad.push(`${file.name}: over 10 MB`)
        continue
      }
      try {
        added.push({ id: nextId.current++, name: file.name, source: await file.text() })
      } catch {
        bad.push(`${file.name}: couldn't be read`)
      }
    }
    setRejected(bad)
    if (added.length === 0) return
    setItems((prev) => {
      // An empty paste box is replaced by the files rather than kept as a blank entry.
      const keep = prev.filter((i) => i.name !== "" || i.source.trim() !== "")
      return [...keep, ...added]
    })
    setSelectedId(added[0]!.id)
  }

  function updateSource(source: string) {
    setItems((prev) => prev.map((i) => (i.id === selected.id ? { ...i, source } : i)))
  }

  function remove(id: number) {
    const rest = items.filter((i) => i.id !== id)
    if (rest.length === 0) {
      clearAll()
      return
    }
    setItems(rest)
    if (selectedId === id) setSelectedId(rest[0]!.id)
  }

  function clearAll() {
    const id = nextId.current++
    setItems([{ id, name: "", source: "" }])
    setSelectedId(id)
    setDone({})
    setRejected([])
  }

  function loadExample() {
    const id = nextId.current++
    setItems((prev) => [...prev.filter((i) => i.name !== "" || i.source.trim() !== ""), { id, name: "example.svg", source: EXAMPLE }])
    setSelectedId(id)
    setRejected([])
  }

  const onDragEnter = (e: DragEvent) => {
    if (!e.dataTransfer.types.includes("Files")) return
    e.preventDefault()
    dragDepth.current++
    setDragOver(true)
  }
  const onDragLeave = () => {
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setDragOver(false)
  }
  const onDrop = (e: DragEvent) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    dragDepth.current = 0
    setDragOver(false)
    void addFiles(e.dataTransfer.files)
  }

  const current = done[selected.id]
  const pending = selected.source.trim() !== "" && (!current || current.input !== selected.source || current.key !== optionsKey)
  const result = selected.source.trim() !== "" ? current?.result : undefined
  const fileItems = items.filter((i) => i.name !== "" || items.length > 1)
  const finished = items.map((item, index) => ({ item, name: names[index]!, d: done[item.id] })).filter(
    (x): x is { item: Item; name: string; d: Done & { result: Extract<OptimizeResult, { ok: true }> } } =>
      !!x.d?.result.ok && x.d.input === x.item.source,
  )

  async function downloadAll() {
    for (const [i, x] of finished.entries()) {
      if (i > 0) await new Promise((resolve) => setTimeout(resolve, 350)) // browsers drop rapid-fire downloads
      downloadSvg(x.d.result.data, x.name)
    }
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start">
      {/* Input */}
      <div
        className={cn(
          "grid min-w-0 grid-cols-1 content-start gap-4 rounded-xl transition-shadow",
          dragOver && "ring-2 ring-accent-500 ring-offset-4 ring-offset-background",
        )}
        onDragEnter={onDragEnter}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) e.preventDefault()
        }}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <div className="grid gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".svg,image/svg+xml"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              if (e.target.files) void addFiles(e.target.files)
              e.target.value = "" // so picking the same file again still fires
            }}
          />
          <div className="flex gap-2 max-md:flex-col">
            <Button
              type="button"
              onClick={() => fileInput.current?.click()}
              aria-describedby={`${uid}-files-hint`}
              className="h-11 px-5 text-base max-md:w-full pointer-coarse:h-14"
            >
              <FileSvg className="size-5!" />
              Choose SVG files
            </Button>
            <Button type="button" variant="outline" onClick={loadExample} className="h-11 px-4 text-base max-md:w-full md:text-sm">
              Try an example
            </Button>
          </div>
          <p id={`${uid}-files-hint`} className="text-xs text-muted-foreground">
            {fine && "Or drop them here. "}Everything runs in this browser: files never leave your device.
          </p>
          {rejected.length > 0 && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">
              Skipped {rejected.join("; ")}.
            </p>
          )}
        </div>

        {fileItems.length > 0 && (
          <FileList
            items={fileItems}
            names={names}
            allItems={items}
            done={done}
            selectedId={selected.id}
            onSelect={setSelectedId}
            onRemove={remove}
            onDownloadAll={finished.length > 1 ? downloadAll : undefined}
            onClear={clearAll}
          />
        )}

        <div className="grid gap-1.5">
          <label htmlFor={`${uid}-source`} className="text-sm font-medium">
            {selected.name ? `Markup of ${selected.name}` : "SVG markup"}
          </label>
          <Textarea
            id={`${uid}-source`}
            value={selected.source}
            onChange={(e) => updateSource(e.target.value)}
            placeholder={'<svg xmlns="http://www.w3.org/2000/svg" …'}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={result && !result.ok ? true : undefined}
            aria-describedby={`${uid}-source-hint`}
            className="h-44 resize-y font-mono text-xs leading-relaxed field-sizing-fixed! [overflow-wrap:anywhere] max-md:text-base md:text-xs"
          />
          <p id={`${uid}-source-hint`} className="text-xs text-muted-foreground">
            Paste markup or choose a file. Edits are optimized as you type.
          </p>
        </div>
      </div>

      {/* Result */}
      <ResultPanel label="Optimized SVG" className="min-w-0 grid-cols-1 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <Result
          result={result}
          input={current?.input ?? ""}
          pending={pending}
          name={names[items.indexOf(selected)]!}
        />
      </ResultPanel>

      {/* Options */}
      <OptionsPanel options={options} onChange={setOptions} onReset={() => writeOptions(DEFAULT_OPTIONS)} />
    </div>
  )
}

function FileList({
  items,
  allItems,
  names,
  done,
  selectedId,
  onSelect,
  onRemove,
  onDownloadAll,
  onClear,
}: {
  items: Item[]
  allItems: Item[]
  names: string[]
  done: Record<number, Done>
  selectedId: number
  onSelect: (id: number) => void
  onRemove: (id: number) => void
  onDownloadAll?: () => void
  onClear: () => void
}) {
  const id = useId()
  return (
    <section className="grid min-w-0 gap-2" aria-labelledby={`${id}-files`}>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel id={`${id}-files`}>
          {items.length} {items.length === 1 ? "file" : "files"}
        </SectionLabel>
        <div className="flex gap-2">
          {onDownloadAll && (
            <Button type="button" variant="outline" onClick={onDownloadAll} className="h-11 px-3 md:h-7 md:px-2 md:text-xs">
              <Download />
              Download all
            </Button>
          )}
          <Button type="button" variant="ghost" onClick={onClear} className="h-11 px-3 md:h-7 md:px-2 md:text-xs">
            Clear
          </Button>
        </div>
      </div>
      <ul className="grid gap-2">
        {items.map((item) => {
          const d = done[item.id]
          const fresh = d && d.input === item.source ? d.result : undefined
          const active = item.id === selectedId
          const label = item.name || (item.source.trim() ? "Pasted markup" : "Empty paste")
          return (
            <li
              key={item.id}
              className={cn(
                "flex min-w-0 items-center gap-1 rounded-lg border pr-1 transition-colors",
                active ? "border-ring bg-field" : "border-field-border",
              )}
            >
              <button
                type="button"
                onClick={() => onSelect(item.id)}
                aria-pressed={active}
                aria-label={`Show ${label}`}
                className="grid min-h-11 min-w-0 flex-1 gap-0.5 rounded-lg px-3 py-1.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="truncate text-sm">{label}</span>
                <span className="text-xs text-muted-foreground tabular">
                  {!fresh ? (
                    item.source.trim() ? "Optimizing…" : "—"
                  ) : fresh.ok ? (
                    <>
                      {formatBytes(fresh.before)} → {formatBytes(fresh.after)}{" "}
                      <Savings before={fresh.before} after={fresh.after} />
                    </>
                  ) : (
                    <span className="text-destructive">Couldn&apos;t optimize</span>
                  )}
                </span>
              </button>
              {fresh?.ok && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => downloadSvg(fresh.data, names[allItems.indexOf(item)]!)}
                  aria-label={`Download ${names[allItems.indexOf(item)]}`}
                  className="size-11 shrink-0 md:size-8"
                >
                  <Download />
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onRemove(item.id)}
                aria-label={`Remove ${label}`}
                className="size-11 shrink-0 md:size-8"
              >
                <X />
              </Button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Savings({ before, after }: { before: number; after: number }) {
  return (
    <span className={cn("font-medium", savingsPercent(before, after) > 0 ? "text-text-accent" : "text-muted-foreground")}>
      {formatSavings(before, after)}
    </span>
  )
}

function Result({ result, input, pending, name }: { result?: OptimizeResult; input: string; pending: boolean; name: string }) {
  const ok = result?.ok ? result : null
  return (
    <>
      <div className="grid gap-2">
        <SectionLabel>Size</SectionLabel>
        <div aria-live="polite" className="min-h-7">
          {!result ? (
            pending ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2Icon className="size-4 animate-spin" aria-hidden />
                Optimizing…
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Paste SVG markup or choose a file. The optimized version, its size and a preview show up here.
              </p>
            )
          ) : result.ok ? (
            <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-lg font-medium tabular sm:text-xl">
              <span className="text-muted-foreground">{formatBytes(result.before)}</span>
              <span aria-hidden className="text-muted-foreground">
                →
              </span>
              <span className="sr-only">to</span>
              <span>{formatBytes(result.after)}</span>
              <span className="text-sm">
                <Savings before={result.before} after={result.after} />
              </span>
              {pending && <Loader2Icon className="size-4 self-center animate-spin text-muted-foreground" aria-label="Updating" />}
            </p>
          ) : (
            <div role="alert" className="grid gap-1 rounded-lg bg-destructive/10 px-3 py-2 text-sm break-words text-destructive">
              <p className="font-medium">Couldn&apos;t read this SVG.</p>
              <p className="font-mono text-xs [overflow-wrap:anywhere]">{result.error}</p>
            </div>
          )}
        </div>
      </div>

      {ok && (
        <>
          <Previews original={input} optimized={ok.data} />
          <Output data={ok.data} name={name} />
        </>
      )}
    </>
  )
}

// A checkerboard so transparent areas read as transparent, in both themes.
const CHECKER: CSSProperties = {
  backgroundImage:
    "repeating-conic-gradient(color-mix(in oklab, var(--color-muted-foreground) 16%, transparent) 0 25%, transparent 0 50%)",
  backgroundSize: "16px 16px",
}

function Previews({ original, optimized }: { original: string; optimized: string }) {
  return (
    <section className="grid min-w-0 gap-2" aria-label="Preview">
      <SectionLabel>Preview</SectionLabel>
      <div className="grid gap-3 sm:grid-cols-2">
        {[
          { label: "Original", markup: original },
          { label: "Optimized", markup: optimized },
        ].map((p) => (
          <figure key={p.label} className="grid min-w-0 gap-1.5">
            <div style={CHECKER} className="flex h-44 items-center justify-center overflow-hidden rounded-lg border border-field-border p-3 sm:h-52">
              <SvgImage markup={p.markup} alt={`${p.label} SVG`} />
            </div>
            <figcaption className="text-xs text-muted-foreground">{p.label}</figcaption>
          </figure>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        Previews are drawn as images, so scripts in an SVG never run here. They should look the same; if not, turn an option
        off.
      </p>
    </section>
  )
}

function Output({ data, name }: { data: string; name: string }) {
  const id = useId()
  return (
    <section className="grid min-w-0 gap-2" aria-labelledby={`${id}-markup`}>
      <SectionLabel id={`${id}-markup`}>Optimized markup</SectionLabel>
      <pre
        tabIndex={0}
        aria-labelledby={`${id}-markup`}
        className="max-h-64 overflow-auto rounded-lg border border-field-border bg-field px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere] outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {data}
      </pre>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <Button type="button" onClick={() => copy(data, "SVG")} className={cn(BUTTON, "max-sm:col-span-1")}>
          <Copy />
          Copy
        </Button>
        <Button type="button" variant="outline" onClick={() => downloadSvg(data, name)} className={BUTTON}>
          <Download />
          Download
        </Button>
        <Button type="button" variant="outline" onClick={() => copy(svgDataUri(data), "Data URI")} className={BUTTON}>
          <Copy />
          Data URI
        </Button>
        <Button type="button" variant="outline" onClick={() => copy(cssBackground(data), "CSS")} className={BUTTON}>
          <Copy />
          CSS background
        </Button>
      </div>
      <p className="text-xs break-words text-muted-foreground">
        Downloads as <span className="font-mono">{name}</span>. The data URI is URL-encoded, which is smaller than base64 for
        SVG.
      </p>
    </section>
  )
}

/** A bigger slider thumb on phones (tools.css draws a 20px one). */
const BIG_THUMB =
  "max-md:[&::-webkit-slider-thumb]:size-7! max-md:[&::-webkit-slider-thumb]:-mt-[11px]! max-md:[&::-moz-range-thumb]:size-7!"

function OptionsPanel({
  options,
  onChange,
  onReset,
}: {
  options: SvgOptions
  onChange: (change: Partial<SvgOptions>) => void
  onReset: () => void
}) {
  const id = useId()
  const isDefault = JSON.stringify(options) === JSON.stringify(DEFAULT_OPTIONS)
  const fill = ((options.precision - PRECISION.min) / (PRECISION.max - PRECISION.min)) * 100
  return (
    <section className="grid min-w-0 content-start gap-5" aria-labelledby={`${id}-options`}>
      <div className="flex items-center justify-between gap-2">
        <SectionLabel id={`${id}-options`}>Options</SectionLabel>
        <Button
          type="button"
          variant="ghost"
          onClick={onReset}
          disabled={isDefault}
          className="h-11 px-3 text-sm md:h-7 md:px-2 md:text-xs"
        >
          <RotateCcw />
          Reset
        </Button>
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-baseline justify-between gap-2">
          <label htmlFor={`${id}-precision`} className="text-sm font-medium">
            Precision
          </label>
          <span className="text-sm tabular text-muted-foreground">
            {options.precision} {options.precision === 1 ? "decimal" : "decimals"}
          </span>
        </div>
        <input
          id={`${id}-precision`}
          type="range"
          min={PRECISION.min}
          max={PRECISION.max}
          step={1}
          value={options.precision}
          onChange={(e) => onChange({ precision: Number(e.target.value) })}
          aria-describedby={`${id}-precision-hint`}
          aria-valuetext={`${options.precision} ${options.precision === 1 ? "decimal" : "decimals"}`}
          style={{ "--fill": `${fill}%` } as CSSProperties}
          className={cn("tool-slider h-6 w-full cursor-pointer", BIG_THUMB)}
        />
        <p id={`${id}-precision-hint`} className="text-xs text-muted-foreground">
          Digits kept after the decimal point. Lower is smaller; 0–1 can visibly bend small icons.
        </p>
      </div>

      <Toggle
        checked={options.multipass}
        onChange={(multipass) => onChange({ multipass })}
        label="Multipass"
        description="Runs again until the file stops shrinking. A little smaller, a little slower."
      />
      {TOGGLES.map((t) => (
        <Toggle key={t.key} checked={options[t.key]} onChange={(on) => onChange({ [t.key]: on })} label={t.label} description={t.description} />
      ))}
      <p className="text-xs text-muted-foreground">Options are remembered in this browser.</p>
    </section>
  )
}
