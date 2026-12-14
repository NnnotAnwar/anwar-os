"use client"

import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  Download,
  ImageSquare,
  Loader2Icon,
  Minus,
  Plus,
  RotateCcw,
  ShareIos,
  UserFocus,
} from "@/components/icons"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  composite,
  cvFileName,
  featherAlpha,
  headCrop,
  largestCrop,
  MODEL_EDGE,
  nudgeCrop,
  OUTPUT_EDGE,
  parseHexColor,
  pixelCrop,
  resizeAlpha,
  SHAPES,
  SWATCHES,
  zoomCrop,
  type Framing,
  type Rect,
  type Shape,
  type Size,
} from "../lib/background"
import { targetDimensions } from "../lib/image"
import { cutOut, releaseCutter, type Matte } from "./background-client"
import { ResultPanel, SectionLabel } from "./fields"

type Photo = {
  name: string
  size: Size
  /** The photo at up to OUTPUT_EDGE px, RGBA. */
  rgba: Uint8ClampedArray
  /** The model's matte (~512 px) and the same scaled to `size`. */
  matte: Matte
  alpha: Uint8ClampedArray
}
type Phase = "idle" | "reading" | "loading" | "cutting" | "done" | "error"

const SEGMENT =
  "text-small flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground tabular outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11"
const ICON_BUTTON = "size-11 md:size-9"
const CHECKER: CSSProperties = {
  backgroundColor: "#fff",
  backgroundImage: "conic-gradient(#e4e6ea 25%, transparent 0 50%, #e4e6ea 0 75%, transparent 0)",
  backgroundSize: "20px 20px",
}
const DEFAULT_CUSTOM = "#cfd9e6"
const JPEG_QUALITY = 0.92
const MAX_FEATHER = 8

/* Phones: the share sheet ("Save Image" puts it in Photos) beats a download. */
const shareQuery = "(pointer: coarse)"
function subscribeShare(onChange: () => void) {
  const mq = window.matchMedia(shareQuery)
  mq.addEventListener("change", onChange)
  return () => mq.removeEventListener("change", onChange)
}
function shareSnapshot() {
  if (!window.matchMedia(shareQuery).matches || typeof navigator.canShare !== "function") return false
  try {
    return navigator.canShare({ files: [new File([new Uint8Array(1)], "probe.png", { type: "image/png" })] })
  } catch {
    return false
  }
}
const useShareFiles = () => useSyncExternalStore(subscribeShare, shareSnapshot, () => false)

/** Decodes a photo upright (EXIF orientation applied). */
async function decode(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() }
    } catch {
      // Fall through: some browsers decode more formats through <img>.
    }
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => {} }
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Draws the photo at `size` and reads its pixels back. */
function pixelsAt(source: CanvasImageSource, size: Size): ImageData {
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) throw new Error("no canvas")
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(source, 0, 0, size.width, size.height)
  const data = ctx.getImageData(0, 0, size.width, size.height)
  canvas.width = canvas.height = 0 // frees the backing store now (Safari keeps it otherwise)
  return data
}

function cropFor(shape: Shape, framing: Framing, photo: Photo): Rect {
  const ratio = SHAPES.find((s) => s.value === shape)!.ratio
  if (ratio === null) return { x: 0, y: 0, ...photo.size }
  return framing === "head" ? headCrop(photo.matte, photo.size, ratio) : largestCrop(photo.size, ratio)
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode"))), type, quality))
}

export function BackgroundRemover() {
  const uid = useId()
  const share = useShareFiles()
  const fileInput = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const job = useRef(0)
  const alive = useRef(true)
  const urls = useRef(new Set<string>())

  const [phase, setPhase] = useState<Phase>("idle")
  const [progress, setProgress] = useState<{ loaded: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [swatch, setSwatch] = useState("white")
  const [custom, setCustom] = useState(DEFAULT_CUSTOM)
  const [shape, setShape] = useState<Shape>("portrait")
  const [framing, setFraming] = useState<Framing>("head")
  const [crop, setCrop] = useState<Rect | null>(null)
  const [feather, setFeather] = useState(1)
  const [saving, setSaving] = useState(false)
  const deferredFeather = useDeferredValue(feather)

  useEffect(() => {
    alive.current = true
    const made = urls.current
    return () => {
      alive.current = false
      releaseCutter()
      for (const url of made) URL.revokeObjectURL(url)
      made.clear()
    }
  }, [])

  const color = swatch === "custom" ? custom : (SWATCHES.find((s) => s.id === swatch)?.color ?? null)
  const background = color ? parseHexColor(color) : null
  const alpha = useMemo(
    () => (photo ? featherAlpha({ data: photo.alpha, width: photo.size.width, height: photo.size.height }, deferredFeather) : null),
    [photo, deferredFeather],
  )
  const box = photo && crop ? pixelCrop(crop, photo.size) : null

  // The preview: the cut-out (transparent) on a canvas; the background is the box behind it.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !photo || !alpha || !crop) return
    const area = pixelCrop(crop, photo.size)
    canvas.width = area.width
    canvas.height = area.height
    canvas.getContext("2d")?.putImageData(new ImageData(composite(photo.rgba, alpha, photo.size, area, null), area.width, area.height), 0, 0)
  }, [photo, alpha, crop])

  async function pick(file: File) {
    const current = ++job.current
    const stale = () => current !== job.current || !alive.current
    setError(null)
    setProgress(null)
    setPhase("reading")
    if (file.type && !file.type.startsWith("image/")) {
      setPhase("error")
      setError("That's not a photo. Use a JPEG, PNG, WebP or HEIC.")
      return
    }
    let full: ImageData
    let small: ImageData
    try {
      const image = await decode(file)
      try {
        full = pixelsAt(image.source, targetDimensions(image.width, image.height, OUTPUT_EDGE))
        small = pixelsAt(image.source, targetDimensions(image.width, image.height, MODEL_EDGE))
      } finally {
        image.close()
      }
    } catch {
      if (stale()) return
      setPhase("error")
      setError("Couldn't open this photo. Use a JPEG, PNG, WebP or HEIC this browser can open.")
      return
    }
    if (stale()) return
    try {
      const matte = await cutOut(small, {
        onStatus: (status) => !stale() && setPhase(status),
        onProgress: (loaded, total) => !stale() && setProgress({ loaded, total }),
      })
      if (stale()) return
      const size = { width: full.width, height: full.height }
      const next: Photo = { name: file.name, size, rgba: full.data, matte, alpha: resizeAlpha(matte, size.width, size.height) }
      setPhoto(next)
      setCrop(cropFor(shape, framing, next))
      setPhase("done")
    } catch (e) {
      if (stale()) return
      setPhase("error")
      setError(e instanceof Error && e.message !== "Stopped" ? e.message : "Couldn't cut out this photo.")
    }
  }

  function changeShape(value: Shape) {
    setShape(value)
    if (photo) setCrop(cropFor(value, framing, photo))
  }
  function changeFraming(value: Framing) {
    setFraming(value)
    if (photo) setCrop(cropFor(shape, value, photo))
  }
  const nudge = (dx: number, dy: number) => photo && crop && setCrop(nudgeCrop(crop, dx, dy, photo.size))
  const zoom = (factor: number) => photo && crop && setCrop(zoomCrop(crop, factor, photo.size))

  async function save(kind: "png" | "jpg") {
    if (!photo || !alpha || !crop) return
    setSaving(true)
    try {
      const area = pixelCrop(crop, photo.size)
      const canvas = document.createElement("canvas")
      canvas.width = area.width
      canvas.height = area.height
      const pixels = composite(photo.rgba, alpha, photo.size, area, kind === "png" ? null : (background ?? { r: 255, g: 255, b: 255 }))
      canvas.getContext("2d")?.putImageData(new ImageData(pixels, area.width, area.height), 0, 0)
      const blob = await toBlob(canvas, kind === "png" ? "image/png" : "image/jpeg", kind === "png" ? undefined : JPEG_QUALITY)
      canvas.width = canvas.height = 0
      const name = cvFileName(photo.name, kind)
      if (share) {
        const files = [new File([blob], name, { type: blob.type })]
        if (navigator.canShare?.({ files })) {
          try {
            await navigator.share({ files })
            return
          } catch (e) {
            if (e instanceof DOMException && e.name === "AbortError") return // closed the sheet
          }
        }
      }
      const url = URL.createObjectURL(blob)
      urls.current.add(url)
      const a = document.createElement("a")
      a.href = url
      a.download = name
      a.rel = "noopener"
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => {
        URL.revokeObjectURL(url)
        urls.current.delete(url)
      }, 30_000)
    } catch {
      setError("Couldn't save the image.")
    } finally {
      if (alive.current) setSaving(false)
    }
  }

  const busy = phase === "reading" || phase === "loading" || phase === "cutting"
  const pct = progress ? Math.min(99, Math.round((progress.loaded / progress.total) * 100)) : 0
  const ratioNote = SHAPES.find((s) => s.value === shape)!.note

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:grid-rows-[auto_1fr] lg:items-start">
      {/* Phones: picker, result, then settings. Desktop: picker and settings left, result right. */}
      <div className="grid min-w-0 justify-items-center gap-2 text-center lg:col-start-1 lg:row-start-1 lg:justify-items-start lg:text-left">
        <input
          ref={fileInput}
          id={`${uid}-file`}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void pick(file)
            e.target.value = "" // picking the same photo again still fires
          }}
        />
        <Button
          type="button"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
          aria-describedby={`${uid}-file-hint`}
          className="h-11 w-full px-5 text-base pointer-coarse:h-14 lg:w-auto"
        >
          {busy ? <Loader2Icon className="size-5! animate-spin motion-reduce:animate-none" /> : <ImageSquare className="size-5!" />}
          {photo ? "Choose another photo" : "Choose photo"}
        </Button>
        <p id={`${uid}-file-hint`} className="text-xs text-muted-foreground">
          Works best with one person facing the camera.
          <span className="mt-1 block font-medium text-foreground">Your photo never leaves your device.</span>
        </p>
      </div>

      <ResultPanel label="Cut-out photo" className="min-w-0 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <div className="grid gap-1">
          <SectionLabel>Result</SectionLabel>
          <p className="text-sm tabular" aria-live="polite">
            {phase === "idle" && "Choose a photo to cut out."}
            {phase === "reading" && "Reading the photo…"}
            {phase === "loading" && (progress ? `Loading the model… ${pct}%` : "Loading the model…")}
            {phase === "cutting" && "Cutting out…"}
            {phase === "done" && box && (
              <>
                Done · {box.width} × {box.height} px
              </>
            )}
            {phase === "error" && <span className="text-destructive">{error}</span>}
          </p>
          {phase === "loading" && (
            <p className="text-xs text-muted-foreground">About 10 MB the first time; after that this browser keeps it.</p>
          )}
        </div>
        {phase === "loading" && progress && (
          <div
            role="progressbar"
            aria-label="Model download"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-accent-500 transition-[width] duration-200" style={{ width: `${pct}%` }} />
          </div>
        )}

        {photo && box ? (
          <div className={cn("grid justify-items-center gap-4", busy && "opacity-60")}>
            <div
              className="relative overflow-hidden rounded-xl border shadow-sm"
              style={{ ...(background ? { backgroundColor: color! } : CHECKER), aspectRatio: `${box.width} / ${box.height}` }}
            >
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={`Cut-out of ${photo.name || "your photo"}${background ? "" : " on a transparent background"}`}
                className="block h-auto max-h-[70vh] w-auto max-w-full"
              />
            </div>
            {error && phase === "done" && <p className="text-xs text-destructive">{error}</p>}
            <div className="grid w-full gap-2 sm:flex sm:w-auto">
              <Button type="button" onClick={() => save("png")} disabled={saving || busy} className="h-11 px-4 text-base sm:h-9 sm:text-sm">
                {share ? <ShareIos /> : <Download />}
                PNG, transparent
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => save("jpg")}
                disabled={saving || busy}
                className="h-11 px-4 text-base sm:h-9 sm:text-sm"
              >
                {share ? <ShareIos /> : <Download />}
                {background ? "JPEG, with background" : "JPEG, on white"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid justify-items-center gap-2 py-6 text-center">
            {busy ? (
              <Loader2Icon className="size-8 animate-spin text-text-accent motion-reduce:animate-none" />
            ) : (
              <UserFocus className="size-8 text-muted-foreground/60" />
            )}
            <p className="max-w-xs text-sm text-muted-foreground">
              Your cut-out shows up here, ready for a CV: a clean background and a head-and-shoulders crop. Everything runs in this
              browser.
            </p>
          </div>
        )}
      </ResultPanel>

      {photo && (
        <div className="grid min-w-0 content-start gap-5 lg:col-start-1 lg:row-start-2">
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Background</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Background">
              {SWATCHES.map((s) => (
                <Swatch key={s.id} label={s.label} checked={swatch === s.id} onSelect={() => setSwatch(s.id)} style={s.color ? { backgroundColor: s.color } : CHECKER} />
              ))}
              <label
                className={cn(
                  "relative grid size-11 cursor-pointer place-items-center rounded-full ring-2 ring-inset md:size-9",
                  swatch === "custom" ? "ring-accent-500" : "ring-transparent",
                )}
                title="Custom colour"
              >
                <input
                  type="color"
                  value={custom}
                  aria-label="Custom colour"
                  onChange={(e) => {
                    setCustom(e.target.value)
                    setSwatch("custom")
                  }}
                  onClick={() => setSwatch("custom")}
                  className="size-full cursor-pointer appearance-none rounded-full border-0 bg-transparent p-[3px] [&::-moz-color-swatch]:rounded-full [&::-webkit-color-swatch]:rounded-full [&::-webkit-color-swatch]:border-hairline [&::-webkit-color-swatch-wrapper]:p-0"
                />
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              {swatch === "custom" ? `Custom colour ${custom}.` : SWATCHES.find((s) => s.id === swatch)?.label}
              {swatch === "transparent" && " The PNG keeps it; JPEG puts it on white."}
            </p>
          </fieldset>

          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-sm font-medium">Shape</legend>
            <div className="segmented grid w-full grid-cols-4" role="radiogroup" aria-label="Shape">
              {SHAPES.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  role="radio"
                  aria-checked={shape === s.value}
                  onClick={() => changeShape(s.value)}
                  className={cn(SEGMENT, shape === s.value && "segment-active text-foreground")}
                >
                  {s.label}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{ratioNote}</p>
          </fieldset>

          {shape !== "original" && (
            <>
              <fieldset className="grid gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Framing</legend>
                <div className="segmented grid w-full grid-cols-2" role="radiogroup" aria-label="Framing">
                  {(
                    [
                      ["head", "Head and shoulders"],
                      ["whole", "Whole photo"],
                    ] as const
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={framing === value}
                      onClick={() => changeFraming(value)}
                      className={cn(SEGMENT, framing === value && "segment-active text-foreground")}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="grid gap-1.5">
                <SectionLabel>Adjust the crop</SectionLabel>
                <div className="flex flex-wrap gap-2">
                  <IconButton label="Move up" onClick={() => nudge(0, -0.04)}>
                    <ArrowUp />
                  </IconButton>
                  <IconButton label="Move down" onClick={() => nudge(0, 0.04)}>
                    <ArrowDown />
                  </IconButton>
                  <IconButton label="Move left" onClick={() => nudge(-0.04, 0)}>
                    <ArrowLeft />
                  </IconButton>
                  <IconButton label="Move right" onClick={() => nudge(0.04, 0)}>
                    <ArrowRight />
                  </IconButton>
                  <IconButton label="Zoom in" onClick={() => zoom(1 / 1.1)}>
                    <Plus />
                  </IconButton>
                  <IconButton label="Zoom out" onClick={() => zoom(1.1)}>
                    <Minus />
                  </IconButton>
                  <IconButton label="Reset the crop" onClick={() => setCrop(cropFor(shape, framing, photo))}>
                    <RotateCcw />
                  </IconButton>
                </div>
              </div>
            </>
          )}

          <div className="grid gap-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={`${uid}-feather`} className="text-sm font-medium">
                Soften edges
              </label>
              <span className="text-xs text-muted-foreground tabular">{feather === 0 ? "Off" : `${feather} px`}</span>
            </div>
            <input
              id={`${uid}-feather`}
              type="range"
              min={0}
              max={MAX_FEATHER}
              step={1}
              value={feather}
              onChange={(e) => setFeather(Number(e.target.value))}
              aria-valuetext={feather === 0 ? "Off" : `${feather} pixels`}
              style={{ "--fill": `${(feather / MAX_FEATHER) * 100}%` } as CSSProperties}
              className="tool-slider h-6 w-full cursor-pointer max-md:h-11"
            />
            <p className="text-xs text-muted-foreground">Blurs the cut a little, which hides a rough outline around hair.</p>
          </div>
        </div>
      )}
    </div>
  )
}

function Swatch({ label, checked, onSelect, style }: { label: string; checked: boolean; onSelect: () => void; style: CSSProperties }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onSelect}
      className={cn(
        "grid size-11 place-items-center rounded-full border-2 p-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:size-9",
        checked ? "border-accent-500" : "border-transparent",
      )}
    >
      <span className="grid size-full place-items-center rounded-full border border-hairline" style={style}>
        {checked && <Check className="size-4 text-neutral-700" />}
      </span>
    </button>
  )
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Button type="button" variant="outline" size="icon" onClick={onClick} aria-label={label} title={label} className={ICON_BUTTON}>
      {children}
    </Button>
  )
}
