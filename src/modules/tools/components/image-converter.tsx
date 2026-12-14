"use client"

import { useEffect, useId, useRef, useState, useSyncExternalStore, type DragEvent } from "react"
import { Download, ImageSquare, Loader2Icon, ShareIos, Upload, X } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { parseNumberInput } from "../lib/format"
import {
  ACCEPT,
  checkInput,
  DEFAULT_QUALITY,
  FORMATS,
  formatBytes,
  formatInfo,
  formatSavings,
  outputFileName,
  parseMaxEdge,
  savingsPercent,
  SIZE_PRESETS,
  uniqueFileNames,
  type OutputFormat,
} from "../lib/image"
import type { ConvertResult, ConvertSettings, ConvertStage } from "../lib/image-encode"
import { NumberField, ResultPanel, SectionLabel } from "./fields"
import { convertInBackground, releaseConverter } from "./image-convert-client"

type Size = "original" | "custom" | `${number}`

type Done = ConvertResult & { url: string; thumbUrl: string; settings: ConvertSettings }
type Item = {
  id: number
  file: File
  heic: boolean
  /** queued/working: being converted with `settings`; waiting: settings were invalid when added. */
  status: "waiting" | "queued" | "working" | "done" | "error"
  settings: ConvertSettings
  stage?: ConvertStage
  result?: Done
  error?: string
}

const STAGE_LABEL: Record<ConvertStage, string> = { decoding: "Reading…", resizing: "Resizing…", encoding: "Encoding…" }
const HEIC_HELP =
  "This browser can't open HEIC. On an iPhone, pick photos with Choose photos (Safari hands over a JPEG copy) or set Settings → Camera → Formats → Most Compatible. Elsewhere, export as JPEG first."
const SEGMENT =
  "text-small flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground tabular outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11"
const CHIP =
  "text-small flex h-8 min-w-14 items-center justify-center rounded-full border px-3 text-muted-foreground tabular outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:px-4 aria-checked:border-accent-500 aria-checked:bg-secondary aria-checked:text-foreground"
/** A bigger slider thumb on phones (tools.css draws a 20px one). */
const BIG_THUMB =
  "max-md:[&_.tool-slider::-webkit-slider-thumb]:size-7! max-md:[&_.tool-slider::-webkit-slider-thumb]:-mt-[11px]! max-md:[&_.tool-slider::-moz-range-thumb]:size-7!"

const keyOf = (s: ConvertSettings) => `${s.format}:${s.format === "png" ? "-" : s.quality}:${s.maxEdge ?? "original"}`

let requestId = 0

function download(url: string, name: string) {
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.rel = "noopener"
  document.body.append(a)
  a.click()
  a.remove()
}

/**
 * Phones: the share sheet ("Save Image" puts it in Photos) beats a download,
 * which iOS files away in Files and stops after the first of several.
 */
const shareQuery = "(pointer: coarse)"
function subscribeShare(onChange: () => void) {
  const mq = window.matchMedia(shareQuery)
  mq.addEventListener("change", onChange)
  return () => mq.removeEventListener("change", onChange)
}
function shareSnapshot() {
  if (!window.matchMedia(shareQuery).matches || typeof navigator.canShare !== "function") return false
  try {
    return navigator.canShare({ files: [new File([new Uint8Array(1)], "probe.jpg", { type: "image/jpeg" })] })
  } catch {
    return false
  }
}
const useShareFiles = () => useSyncExternalStore(subscribeShare, shareSnapshot, () => false)

/** Shares files when the platform takes them; otherwise downloads one after another. */
async function saveFiles(entries: { blob: Blob; url: string; name: string }[], share: boolean) {
  if (share) {
    const files = entries.map((e) => new File([e.blob], e.name, { type: e.blob.type }))
    if (navigator.canShare?.({ files })) {
      try {
        await navigator.share({ files })
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return // closed the sheet
        console.warn("image converter: share failed, downloading instead", error)
      }
    }
  }
  for (const [i, e] of entries.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 350)) // browsers drop rapid-fire downloads
    download(e.url, e.name)
  }
}

export function ImageConverter() {
  const uid = useId()
  const share = useShareFiles()
  const [format, setFormat] = useState<OutputFormat>("webp")
  const [qualities, setQualities] = useState<Record<OutputFormat, string>>(() => ({
    jpeg: String(DEFAULT_QUALITY.jpeg),
    webp: String(DEFAULT_QUALITY.webp),
    avif: String(DEFAULT_QUALITY.avif),
    png: String(DEFAULT_QUALITY.png),
  }))
  const [size, setSize] = useState<Size>("original")
  const [custom, setCustom] = useState("1600")

  const [items, setItemsState] = useState<Item[]>([])
  const [rejected, setRejected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  // The queue runs outside React's render cycle, so it reads the list from a ref kept in step with state.
  const itemsRef = useRef<Item[]>([])
  const urlsRef = useRef(new Set<string>())
  const running = useRef(false)
  const alive = useRef(true)
  const dragDepth = useRef(0)
  const nextId = useRef(1)
  const fileInput = useRef<HTMLInputElement>(null)

  const setItems = (fn: (items: Item[]) => Item[]) => {
    itemsRef.current = fn(itemsRef.current)
    setItemsState(itemsRef.current)
  }
  const patch = (id: number, change: Partial<Item>) =>
    setItems((list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)))
  const track = (blob: Blob) => {
    const url = URL.createObjectURL(blob)
    urlsRef.current.add(url)
    return url
  }
  const revoke = (done: Done | undefined) => {
    if (!done) return
    for (const url of [done.url, done.thumbUrl]) {
      URL.revokeObjectURL(url)
      urlsRef.current.delete(url)
    }
  }

  useEffect(() => {
    alive.current = true
    const urls = urlsRef.current
    return () => {
      alive.current = false
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
      releaseConverter()
    }
  }, [])

  // Settings as typed → what the encoder gets, or why it can't run.
  const info = formatInfo(format)
  const qualityValue = parseNumberInput(qualities[format])
  const qualityError =
    info.lossy && !(Number.isInteger(qualityValue) && qualityValue >= 1 && qualityValue <= 100) ? "Use a whole number, 1–100" : undefined
  const customEdge = size === "custom" ? parseMaxEdge(custom) : null
  const sizeError = typeof customEdge === "string" ? customEdge : undefined
  const maxEdge = size === "original" ? null : size === "custom" ? (typeof customEdge === "number" ? customEdge : null) : Number(size)
  const settings: ConvertSettings | null =
    qualityError || sizeError ? null : { format, quality: info.lossy ? qualityValue : 100, maxEdge }
  const currentKey = settings ? keyOf(settings) : null

  async function pump() {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      // One image at a time: phones have little memory for decoded photos.
      for (;;) {
        const next = itemsRef.current.find((item) => item.status === "queued")
        if (!next || !alive.current) break
        const { id, file, settings: used } = next
        patch(id, { status: "working", stage: "decoding", error: undefined })
        try {
          const result = await convertInBackground({ id: ++requestId, file, ...used }, (stage) => {
            if (alive.current) patch(id, { stage })
          })
          if (!alive.current) break
          const current = itemsRef.current.find((item) => item.id === id)
          if (!current) continue // removed while converting
          revoke(current.result)
          const done: Done = { ...result, url: track(result.blob), thumbUrl: track(result.thumb), settings: used }
          // Settings changed mid-image ("Convert again"): keep this result on show and go round once more.
          const redo = keyOf(current.settings) !== keyOf(used)
          patch(id, { status: redo ? "queued" : "done", stage: undefined, result: done })
        } catch (error) {
          if (!alive.current) break
          const current = itemsRef.current.find((item) => item.id === id)
          if (!current) continue
          const message = error instanceof Error ? error.message : "Couldn't convert this image."
          patch(id, { status: "error", stage: undefined, error: current.heic && message.startsWith("Couldn't read") ? HEIC_HELP : message })
        }
      }
    } finally {
      running.current = false
      if (alive.current) setBusy(false)
    }
  }

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list)
    if (files.length === 0) return
    const skipped: string[] = []
    const added: Item[] = []
    for (const file of files) {
      const check = checkInput(file)
      if (check === "unsupported") {
        skipped.push(file.name || "Unnamed file")
        continue
      }
      added.push({
        id: nextId.current++,
        file,
        heic: check === "heic",
        status: settings ? "queued" : "waiting",
        settings: settings ?? { format, quality: DEFAULT_QUALITY[format], maxEdge: null },
      })
    }
    setRejected(skipped)
    if (added.length === 0) return
    setItems((list) => [...list, ...added])
    void pump()
  }

  /** Re-queues everything not already converted with the current settings. */
  function convertAgain() {
    if (!settings) return
    const key = keyOf(settings)
    setItems((list) =>
      list.map((item) =>
        keyOf(item.settings) === key && item.status !== "waiting" && item.status !== "error"
          ? item
          : { ...item, settings, status: item.status === "working" ? "working" : "queued", error: undefined },
      ),
    )
    void pump()
  }

  function remove(id: number) {
    revoke(itemsRef.current.find((i) => i.id === id)?.result)
    setItems((list) => list.filter((i) => i.id !== id))
  }

  function clearAll() {
    for (const item of itemsRef.current) revoke(item.result)
    setItems(() => [])
    setRejected([])
  }

  // Output names, unique within the batch ("IMG.webp", "IMG (2).webp").
  const names = uniqueFileNames(items.map((item) => outputFileName(item.file.name, (item.result?.settings ?? item.settings).format)))
  const done = items.flatMap((item, index) => (item.result ? [{ item, result: item.result, name: names[index]! }] : []))
  const totalIn = done.reduce((sum, d) => sum + d.item.file.size, 0)
  const totalOut = done.reduce((sum, d) => sum + d.result.blob.size, 0)
  const finished = items.filter((item) => item.status === "done" || item.status === "error").length
  const stale =
    currentKey !== null &&
    items.some(
      (item) =>
        item.status === "waiting" ||
        ((item.status === "done" || item.status === "error") && keyOf(item.settings) !== currentKey),
    )

  async function save(entries: typeof done) {
    setSaving(true)
    try {
      await saveFiles(
        entries.map((d) => ({ blob: d.result.blob, url: d.result.url, name: d.name })),
        share,
      )
    } finally {
      setSaving(false)
    }
  }

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files")

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="grid min-w-0 content-start gap-5">
        <div
          onDragEnter={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            dragDepth.current++
            setDragOver(true)
          }}
          onDragOver={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            e.dataTransfer.dropEffect = "copy"
          }}
          onDragLeave={(e) => {
            if (!hasFiles(e)) return
            dragDepth.current = Math.max(0, dragDepth.current - 1)
            if (dragDepth.current === 0) setDragOver(false)
          }}
          onDrop={(e) => {
            if (!hasFiles(e)) return
            e.preventDefault()
            dragDepth.current = 0
            setDragOver(false)
            addFiles(e.dataTransfer.files)
          }}
          className={cn(
            "grid justify-items-center gap-2 rounded-xl text-center transition-colors pointer-fine:border-2 pointer-fine:border-dashed pointer-fine:border-hairline pointer-fine:px-4 pointer-fine:py-6",
            dragOver && "border-accent-500 bg-secondary/60",
          )}
        >
          <Upload className="size-6 text-text-accent pointer-coarse:hidden" />
          <input
            ref={fileInput}
            id={`${uid}-files`}
            type="file"
            accept={ACCEPT}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              if (e.target.files) addFiles(e.target.files)
              e.target.value = "" // so picking the same photo again still fires
            }}
          />
          <Button
            type="button"
            onClick={() => fileInput.current?.click()}
            aria-describedby={`${uid}-files-hint`}
            className="h-11 px-5 text-base max-md:w-full pointer-coarse:h-14 pointer-coarse:w-full"
          >
            <ImageSquare className="size-5!" />
            Choose photos
          </Button>
          <p id={`${uid}-files-hint`} className="text-xs text-muted-foreground">
            <span className="pointer-coarse:hidden">or drop them here. </span>JPEG, PNG, WebP, AVIF, GIF (first frame) and HEIC
            where the browser opens it.
            <span className="mt-1 block font-medium text-foreground">Photos never leave your device.</span>
          </p>
        </div>

        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Convert to</legend>
          <div className="segmented grid w-full grid-cols-4" role="radiogroup" aria-label="Convert to" aria-describedby={`${uid}-format`}>
            {FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="radio"
                aria-checked={format === f.value}
                onClick={() => setFormat(f.value)}
                className={cn(SEGMENT, format === f.value && "segment-active text-foreground")}
              >
                {f.label}
              </button>
            ))}
          </div>
          <p id={`${uid}-format`} className="text-xs text-muted-foreground">
            {FORMAT_NOTE[format]}
          </p>
        </fieldset>

        {info.lossy ? (
          <NumberField
            key={format}
            label="Quality"
            value={qualities[format]}
            onChange={(value) => setQualities((q) => ({ ...q, [format]: value }))}
            range={{ min: 1, max: 100, step: 1 }}
            error={qualityError}
            className={BIG_THUMB}
            hint={
              format === "avif"
                ? "AVIF's scale runs lower: 50–65 looks right for most photos."
                : "Lower is smaller. 75–85 looks like the original for most photos."
            }
          />
        ) : (
          <p className="text-xs text-muted-foreground">PNG is lossless, so there&apos;s no quality setting.</p>
        )}

        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">Longest side</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Longest side">
            {[...SIZE_PRESETS.map((edge) => [edge === null ? "original" : String(edge), edge === null ? "Original" : `${edge}`] as const), ["custom", "Custom"] as const].map(
              ([value, label]) => (
                <button key={value} type="button" role="radio" aria-checked={size === value} onClick={() => setSize(value as Size)} className={CHIP}>
                  {label}
                </button>
              ),
            )}
          </div>
          {size === "custom" ? (
            <PixelField value={custom} onChange={setCustom} error={sizeError} />
          ) : (
            <p className="text-xs text-muted-foreground">
              {size === "original" ? "Keeps the original size." : `Shrinks to ${size} px on the longest side, keeping the shape.`} Never
              enlarges.
            </p>
          )}
        </fieldset>

        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Metadata is stripped.</span> Re-encoding keeps only the pixels, so EXIF
          details such as location, camera and date don&apos;t go along. Photos are turned upright first.
        </p>
      </div>

      <ResultPanel label="Converted images" className="min-w-0">
        {rejected.length > 0 && (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">
            <span className="font-medium">{listNames(rejected)}:</span> not an image. Use JPEG, PNG, WebP, AVIF or GIF.
          </p>
        )}
        {items.length === 0 ? (
          <div className="grid justify-items-center gap-2 py-6 text-center">
            <ImageSquare className="size-8 text-muted-foreground/60" />
            <p className="max-w-xs text-sm text-muted-foreground">
              Converted images show up here, with their new size. Everything runs in this browser: photos never leave your device.
            </p>
          </div>
        ) : (
          <>
            <div className="grid gap-3">
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                <div className="grid min-w-0 gap-1">
                  <SectionLabel>
                    {items.length} {items.length === 1 ? "image" : "images"}
                  </SectionLabel>
                  <p className="text-sm tabular" aria-live="polite">
                    {busy ? (
                      `Converting ${Math.min(finished + 1, items.length)} of ${items.length}…`
                    ) : done.length > 0 ? (
                      <>
                        {formatBytes(totalIn)} → <span className="font-semibold">{formatBytes(totalOut)}</span>{" "}
                        <Savings original={totalIn} output={totalOut} />
                      </>
                    ) : (
                      "Nothing converted yet."
                    )}
                  </p>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button
                    type="button"
                    onClick={() => save(done)}
                    disabled={done.length === 0 || saving || busy}
                    className="h-11 flex-1 px-4 text-base sm:h-8 sm:flex-none sm:px-2.5 sm:text-sm"
                  >
                    {share ? <ShareIos /> : <Download />}
                    {share ? "Save all" : done.length > 1 ? `Download all (${done.length})` : "Download"}
                  </Button>
                  <Button type="button" variant="outline" onClick={clearAll} className="h-11 px-4 sm:h-8 sm:px-2.5">
                    Clear
                  </Button>
                </div>
              </div>
              {busy && (
                <div
                  role="progressbar"
                  aria-label="Conversion progress"
                  aria-valuemin={0}
                  aria-valuemax={items.length}
                  aria-valuenow={finished}
                  className="h-1.5 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-accent-500 transition-[width] duration-300"
                    style={{ width: `${(finished / items.length) * 100}%` }}
                  />
                </div>
              )}
              {stale && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/60 px-3 py-2">
                  <p className="text-xs text-muted-foreground">Settings changed since these were made.</p>
                  <Button type="button" variant="outline" onClick={convertAgain} className="h-11 px-4 max-sm:w-full sm:h-7 sm:px-2.5">
                    Convert again
                  </Button>
                </div>
              )}
            </div>

            <ul className="grid gap-3 md:gap-0 md:divide-y md:border-y">
              {items.map((item, index) => (
                <ResultItem
                  key={item.id}
                  item={item}
                  name={names[index]!}
                  share={share}
                  saving={saving}
                  onSave={() => item.result && save([{ item, result: item.result, name: names[index]! }])}
                  onRemove={() => remove(item.id)}
                />
              ))}
            </ul>
          </>
        )}
      </ResultPanel>
    </div>
  )
}

const FORMAT_NOTE: Record<OutputFormat, string> = {
  jpeg: "Opens anywhere. Best for photos you share or upload.",
  webp: "Smaller than JPEG at the same look; works in every current browser and most apps.",
  avif: "Smallest for photos, slower to make. Some older apps can't open it.",
  png: "Lossless, with transparency. Best for screenshots and graphics; photos come out large.",
}

function PixelField({ value, onChange, error }: { value: string; onChange: (value: string) => void; error?: string }) {
  const id = useId()
  return (
    <div className="mt-2 grid max-w-48 gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        Custom longest side
      </label>
      <div className="relative">
        <Input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-10 pr-10 tabular max-md:h-11"
        />
        <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
          px
        </span>
      </div>
      {error && (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function Savings({ original, output }: { original: number; output: number }) {
  return (
    <span className={cn("text-xs font-medium", savingsPercent(original, output) > 0 ? "text-text-accent" : "text-muted-foreground")}>
      {formatSavings(original, output)}
    </span>
  )
}

function listNames(names: string[]) {
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ")
}

function ResultItem({
  item,
  name,
  share,
  saving,
  onSave,
  onRemove,
}: {
  item: Item
  name: string
  share: boolean
  saving: boolean
  onSave: () => void
  onRemove: () => void
}) {
  const r = item.result
  const pending = item.status === "queued" || item.status === "working"
  return (
    // Phones: a card with the actions in a full-width row underneath. Wider: one row per image.
    <li className="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-3 rounded-xl border p-3 md:grid-cols-[3.5rem_minmax(0,1fr)_auto] md:rounded-none md:border-0 md:px-0">
      <div className="relative grid size-16 place-items-center overflow-hidden rounded-lg bg-muted md:size-14">
        {r ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small local blob: preview made in the worker
          <img src={r.thumbUrl} alt="" width={64} height={64} decoding="async" className={cn("size-full object-cover", pending && "opacity-50")} />
        ) : (
          <ImageSquare className="size-6 text-muted-foreground/60" />
        )}
        {item.status === "working" && <Loader2Icon className="absolute size-5 animate-spin text-text-accent motion-reduce:animate-none" />}
      </div>

      <div className="grid min-w-0 gap-0.5">
        {/* Output name once there's an output; until then, the file as picked. */}
        <p className="text-meta truncate" title={r ? name : item.file.name}>
          {r ? name : item.file.name}
        </p>
        {r && (
          <p className="text-xs text-muted-foreground tabular" data-encoder={r.encoder}>
            {formatBytes(item.file.size)} → <span className="text-foreground">{formatBytes(r.blob.size)}</span>{" "}
            <Savings original={item.file.size} output={r.blob.size} />
          </p>
        )}
        {r && (
          <p className="text-caption text-muted-foreground tabular">
            {r.sourceWidth === r.width && r.sourceHeight === r.height
              ? `${r.width} × ${r.height}`
              : `${r.sourceWidth} × ${r.sourceHeight} → ${r.width} × ${r.height}`}
          </p>
        )}
        {item.status === "working" && <p className="text-xs text-text-accent">{STAGE_LABEL[item.stage ?? "decoding"]}</p>}
        {item.status === "queued" && <p className="text-xs text-muted-foreground">Waiting…</p>}
        {item.status === "waiting" && <p className="text-xs text-muted-foreground">Fix the settings to convert.</p>}
        {item.status === "error" && (
          <p role="alert" className="text-xs break-words text-destructive">
            {item.error}
          </p>
        )}
      </div>

      <div className="col-span-2 flex items-center gap-2 md:col-span-1 md:gap-1">
        {r && (
          <Button
            type="button"
            variant="outline"
            onClick={onSave}
            disabled={saving}
            aria-label={`${share ? "Save" : "Download"} ${name}`}
            className="h-11 flex-1 md:h-8 md:flex-none"
          >
            {share ? <ShareIos /> : <Download />}
            {share ? "Save" : "Download"}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={onRemove}
          aria-label={`Remove ${item.file.name}`}
          className="ml-auto size-11 text-muted-foreground md:size-8"
        >
          <X />
        </Button>
      </div>
    </li>
  )
}
