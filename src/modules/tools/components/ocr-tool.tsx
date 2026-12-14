"use client"

import { useEffect, useId, useReducer, useRef, useState, useSyncExternalStore, type DragEvent } from "react"
import { toast } from "sonner"
import { Toggle } from "@/components/editor-fields"
import { Camera, Copy, Download, Loader2Icon, Plus, Refresh, RotateCcw, TextT, Upload } from "@/components/icons"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import {
  appendText,
  cleanupText,
  countUnsure,
  meanConfidence,
  OCR_LANGUAGES,
  parseSavedLangs,
  rotatedSize,
  targetSize,
  tesseractLangs,
  textFileName,
  toggleLang,
  turn,
  UNSURE_BELOW,
  type OcrLang,
  type OcrLine,
  type Rotation,
} from "../lib/ocr"
import { ResultPanel, SectionLabel } from "./fields"
import { OcrCancelled, recognise, releaseOcr, type OcrProgress } from "./ocr-client"

const CHIP =
  "text-small flex h-8 items-center justify-center rounded-full border px-3 text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:h-11 max-md:px-4 aria-checked:border-accent-500 aria-checked:bg-secondary aria-checked:text-foreground"
const SEGMENT =
  "text-small flex h-8 items-center justify-center rounded-lg px-2 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11"

/* ---------- Saved languages: localStorage as an external store ---------- */

const LANGS_KEY = "tools:ocr:langs"
let memoryLangs: string | null = null
const langListeners = new Set<() => void>()

function readLangsRaw(): string | null {
  try {
    return localStorage.getItem(LANGS_KEY)
  } catch {
    return memoryLangs
  }
}
function saveLangs(langs: OcrLang[]) {
  const raw = JSON.stringify(langs)
  try {
    localStorage.setItem(LANGS_KEY, raw)
  } catch {
    memoryLangs = raw
  }
  for (const l of langListeners) l()
}
function subscribeLangs(onChange: () => void) {
  langListeners.add(onChange)
  window.addEventListener("storage", onChange)
  return () => {
    langListeners.delete(onChange)
    window.removeEventListener("storage", onChange)
  }
}
const readLangs = () => parseSavedLangs(readLangsRaw())

/* ---------- Photos ---------- */

type Photo = { id: number; name: string; source: HTMLCanvasElement; rotation: Rotation }

const isImageFile = (file: File) => file.type.startsWith("image/") || /\.(heic|heif|avif|webp)$/i.test(file.name)

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  // Upright as the camera meant it (EXIF orientation). Old Safari takes no options.
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" })
  } catch {
    // fall through
  }
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.decoding = "async"
    img.src = url
    await img.decode()
    return img
  } finally {
    URL.revokeObjectURL(url)
  }
}

let nextPhotoId = 1

/** Decodes a photo and draws it at the size the engine reads best (targetSize), on white. */
async function preparePhoto(file: File): Promise<Photo> {
  let image: ImageBitmap | HTMLImageElement
  try {
    image = await decode(file)
  } catch {
    throw new Error(
      /\.(heic|heif)$/i.test(file.name) || /hei[cf]/i.test(file.type)
        ? "This browser can't open HEIC photos. On an iPhone, choose the photo here (Safari hands over a JPEG); elsewhere, export it as JPEG first."
        : "Couldn't open this image. Use a JPEG, PNG or WebP.",
    )
  }
  const w = "naturalWidth" in image ? image.naturalWidth : image.width
  const h = "naturalHeight" in image ? image.naturalHeight : image.height
  const size = targetSize(w, h)
  if (size.width === 0) throw new Error("This image is empty.")
  const canvas = document.createElement("canvas")
  canvas.width = size.width
  canvas.height = size.height
  const ctx = canvas.getContext("2d")!
  ctx.fillStyle = "#fff" // transparent screenshots would otherwise read as black on black
  ctx.fillRect(0, 0, size.width, size.height)
  ctx.imageSmoothingQuality = "high"
  ctx.drawImage(image, 0, 0, size.width, size.height)
  if ("close" in image) image.close()
  return { id: nextPhotoId++, name: file.name, source: canvas, rotation: 0 }
}

/** Draws `source` turned by `rotation` into `target` (sized to fit `maxEdge`), optionally greyed. */
function drawRotated(source: HTMLCanvasElement, rotation: Rotation, target: HTMLCanvasElement, { maxEdge = Infinity, grey = false } = {}) {
  const turned = rotatedSize(source.width, source.height, rotation)
  const scale = Math.min(1, maxEdge / Math.max(turned.width, turned.height))
  target.width = Math.round(turned.width * scale)
  target.height = Math.round(turned.height * scale)
  const ctx = target.getContext("2d")!
  // A little contrast in grey: faint print on tinted paper reads better.
  if (grey) ctx.filter = "grayscale(1) contrast(1.15)"
  ctx.translate(target.width / 2, target.height / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  const w = source.width * scale
  const h = source.height * scale
  ctx.drawImage(source, -w / 2, -h / 2, w, h)
}

function releaseCanvas(canvas: HTMLCanvasElement | undefined) {
  // iOS caps total canvas memory: give it back straight away.
  if (canvas) canvas.width = canvas.height = 0
}

/* ---------- The text: earlier photos + the current reading, unless edited ---------- */

type Reading = { photoId: number; text: string; confidence: number; lines: OcrLine[]; langs: string; rotation: Rotation }
type Doc = { earlier: string; reading: Reading | null; edited: string | null; joinLines: boolean }
type DocAction =
  | { type: "newPhoto" }
  | { type: "read"; reading: Reading }
  | { type: "edit"; text: string }
  | { type: "joinLines"; value: boolean }
  | { type: "clear" }

const shownText = (d: Doc) =>
  d.edited ?? appendText(d.earlier, d.reading ? cleanupText(d.reading.text, { joinLines: d.joinLines }) : "")

function docReducer(d: Doc, action: DocAction): Doc {
  switch (action.type) {
    case "newPhoto":
      // What's there now (edits included) stays; the next photo's text goes under it.
      return { ...d, earlier: shownText(d), reading: null, edited: null }
    case "read":
      return { ...d, reading: action.reading, edited: null }
    case "edit":
      return { ...d, edited: action.text }
    case "joinLines":
      return { ...d, joinLines: action.value }
    case "clear":
      return { ...d, earlier: "", reading: null, edited: null }
  }
}

type Run =
  | { state: "idle" }
  | { state: "opening" }
  | { state: "working"; progress: OcrProgress }
  | { state: "error"; message: string }

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }))
  const a = document.createElement("a")
  a.href = url
  a.download = name
  a.rel = "noopener"
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function OcrTool() {
  const uid = useId()
  const langs = useSyncExternalStore(subscribeLangs, readLangsRaw, () => null)
  const chosen = parseSavedLangs(langs)
  const langString = tesseractLangs(chosen)

  const [doc, dispatch] = useReducer(docReducer, { earlier: "", reading: null, edited: null, joinLines: false })
  const [photo, setPhoto] = useState<Photo | null>(null)
  const [firstName, setFirstName] = useState<string>()
  const [run, setRun] = useState<Run>({ state: "idle" })
  const [waiting, setWaiting] = useState(0)
  const [showUnsure, setShowUnsure] = useState(false)
  const [dragOver, setDragOver] = useState(false)

  const fileInput = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLCanvasElement>(null)
  const queue = useRef<File[]>([])
  const busy = useRef(false)
  const alive = useRef(true)
  const abort = useRef<AbortController | null>(null)
  /** Bumped by Cancel: a photo still being opened then isn't read. */
  const cancels = useRef(0)
  const photoRef = useRef<Photo | null>(null)
  const dragDepth = useRef(0)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      queue.current = []
      abort.current?.abort()
      releaseCanvas(photoRef.current?.source)
      photoRef.current = null
      void releaseOcr()
    }
  }, [])

  // The preview: the prepared photo, turned as it will be read.
  useEffect(() => {
    if (photo && preview.current) drawRotated(photo.source, photo.rotation, preview.current, { maxEdge: 900 })
  }, [photo])

  function showPhoto(next: Photo) {
    if (photoRef.current && photoRef.current.source !== next.source) releaseCanvas(photoRef.current.source)
    photoRef.current = next
    setPhoto(next)
  }

  /** Reads one photo; false when cancelled (the queue stops then). */
  async function read(p: Photo): Promise<boolean> {
    abort.current?.abort()
    const controller = new AbortController()
    abort.current = controller
    const used = tesseractLangs(readLangs())
    setRun({ state: "working", progress: { stage: "loading", progress: 0 } })
    const canvas = document.createElement("canvas")
    try {
      drawRotated(p.source, p.rotation, canvas, { grey: true })
      const result = await recognise(canvas, used, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (alive.current && !controller.signal.aborted) setRun({ state: "working", progress })
        },
      })
      if (!alive.current || controller.signal.aborted) return false
      dispatch({ type: "read", reading: { photoId: p.id, ...result, langs: used, rotation: p.rotation } })
      setRun({ state: "idle" })
      return true
    } catch (error) {
      if (!alive.current) return false
      if (error instanceof OcrCancelled) {
        setRun({ state: "idle" })
        return false
      }
      console.warn("text from photo: recognition failed", error)
      setRun({
        state: "error",
        message: "Couldn't read this photo. The engine may have run out of memory: try a smaller photo, or reload the page.",
      })
      return true
    } finally {
      releaseCanvas(canvas)
      if (abort.current === controller) abort.current = null
    }
  }

  async function pump() {
    if (busy.current) return
    busy.current = true
    try {
      while (queue.current.length > 0 && alive.current) {
        const file = queue.current.shift()!
        const cancelsBefore = cancels.current
        setWaiting(queue.current.length)
        setRun({ state: "opening" })
        let next: Photo
        try {
          next = await preparePhoto(file)
        } catch (error) {
          if (!alive.current) break
          setRun({ state: "error", message: error instanceof Error ? error.message : "Couldn't open this image." })
          continue
        }
        if (!alive.current) {
          releaseCanvas(next.source)
          break
        }
        setFirstName((name) => name ?? file.name)
        showPhoto(next)
        dispatch({ type: "newPhoto" })
        if (cancels.current !== cancelsBefore) {
          setRun({ state: "idle" }) // cancelled while opening: shown, not read
          break
        }
        if (!(await read(next))) {
          queue.current = []
          break
        }
      }
    } finally {
      busy.current = false
      if (alive.current) setWaiting(0)
    }
  }

  function addFiles(list: FileList | File[]) {
    const files = Array.from(list)
    if (files.length === 0) return
    const images = files.filter(isImageFile)
    if (images.length === 0) {
      setRun({ state: "error", message: "That's not an image. Use a photo, a scan or a screenshot (JPEG, PNG, WebP)." })
      return
    }
    queue.current.push(...images)
    if (busy.current) setWaiting(queue.current.length)
    void pump()
  }

  // Desktop: paste a screenshot or a copied image anywhere on the page.
  const addFilesRef = useRef(addFiles)
  useEffect(() => {
    addFilesRef.current = addFiles
  })
  useEffect(() => {
    function onPaste(e: ClipboardEvent) {
      const files = Array.from(e.clipboardData?.files ?? []).filter(isImageFile)
      if (files.length === 0) return // ordinary text paste, e.g. into the text box
      e.preventDefault()
      addFilesRef.current(files)
    }
    window.addEventListener("paste", onPaste)
    return () => window.removeEventListener("paste", onPaste)
  }, [])

  async function rerun(rotation: Rotation) {
    const p = photoRef.current
    if (!p || busy.current) return
    busy.current = true
    try {
      const next = { ...p, rotation }
      showPhoto(next)
      await read(next)
    } finally {
      busy.current = false
    }
  }

  function cancel() {
    cancels.current++
    queue.current = []
    setWaiting(0)
    abort.current?.abort()
  }

  function clearAll() {
    cancel()
    releaseCanvas(photoRef.current?.source)
    photoRef.current = null
    setPhoto(null)
    setFirstName(undefined)
    setShowUnsure(false)
    setRun({ state: "idle" })
    dispatch({ type: "clear" })
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Text copied")
    } catch {
      toast.error("Couldn't copy. Select the text and copy it by hand.")
    }
  }

  const text = shownText(doc)
  const reading = doc.reading
  const working = run.state === "working" || run.state === "opening"
  const confidence = reading ? meanConfidence(reading.lines) : null
  const unsure = reading ? countUnsure(reading.lines) : 0
  const langsChanged = !!reading && !!photo && reading.photoId === photo.id && reading.langs !== langString
  const unread = !!photo && !working && (!reading || reading.photoId !== photo.id || reading.rotation !== photo.rotation)
  const hasText = text.trim().length > 0

  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer.types).includes("Files")

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
      <div className="grid min-w-0 content-start gap-5 max-lg:contents">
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
            "grid justify-items-center max-lg:order-1 gap-2 rounded-xl text-center transition-colors pointer-fine:border-2 pointer-fine:border-dashed pointer-fine:border-hairline pointer-fine:px-4 pointer-fine:py-6",
            dragOver && "border-accent-500 bg-secondary/60",
          )}
        >
          <Upload className="size-6 text-text-accent pointer-coarse:hidden" />
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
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
            aria-describedby={`${uid}-pick-hint`}
            className="h-11 px-5 text-base max-md:w-full pointer-coarse:h-14 pointer-coarse:w-full"
          >
            {hasText || photo ? <Plus className="size-5!" /> : <Camera className="size-5!" />}
            {hasText || photo ? (
              "Add another photo"
            ) : (
              <>
                <span className="pointer-fine:hidden">Choose or take a photo</span>
                <span className="hidden pointer-fine:inline">Choose a photo</span>
              </>
            )}
          </Button>
          <p id={`${uid}-pick-hint`} className="text-xs text-muted-foreground">
            <span className="pointer-coarse:hidden">or paste (Ctrl/⌘ V) or drop an image here. </span>
            {hasText ? "Its text goes under what's already there." : "Photos, scans and screenshots."}
          </p>
        </div>

        <fieldset className="grid gap-1.5 max-lg:order-2">
          <legend className="mb-1.5 text-sm font-medium">Languages in the photo</legend>
          <div className="flex flex-wrap gap-2" role="group" aria-describedby={`${uid}-langs`}>
            {OCR_LANGUAGES.map((l) => {
              const on = chosen.includes(l.code)
              return (
                <button
                  key={l.code}
                  type="button"
                  role="checkbox"
                  aria-checked={on}
                  onClick={() => saveLangs(toggleLang(chosen, l.code))}
                  className={CHIP}
                >
                  {l.label}
                </button>
              )
            })}
          </div>
          <p id={`${uid}-langs`} className="text-xs text-muted-foreground">
            Pick only what&apos;s there: each extra language is slower and adds guesses. The first time, the engine (4 MB) and each language (2–3 MB) download once from this site.
          </p>
        </fieldset>

        {photo && (
          <div className="grid gap-2 max-lg:order-3">
            <div className="grid place-items-center overflow-hidden rounded-xl border bg-muted/40 p-2">
              <canvas
                ref={preview}
                role="img"
                aria-label={`Preview of ${photo.name || "the photo"}`}
                className={cn("block h-auto max-h-56 w-auto lg:max-h-72 max-w-full rounded-md", working && "opacity-60")}
              />
            </div>
            <div className="flex items-center gap-2">
              <p className="text-caption min-w-0 flex-1 truncate text-muted-foreground" title={photo.name}>
                {photo.name || "Pasted image"}
              </p>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={working || waiting > 0}
                onClick={() => rerun(turn(photo.rotation, -90))}
                aria-label="Rotate left and read again"
                className="size-11 md:size-8"
              >
                <RotateCcw />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={working || waiting > 0}
                onClick={() => rerun(turn(photo.rotation, 90))}
                aria-label="Rotate right and read again"
                className="size-11 md:size-8"
              >
                <Refresh />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Text sideways or upside down? Rotate until it reads left to right.</p>
          </div>
        )}

        <fieldset className="grid gap-1.5 max-lg:order-5">
          <legend className="mb-1.5 text-sm font-medium">Line breaks</legend>
          <div className="segmented grid w-full grid-cols-2" role="radiogroup" aria-label="Line breaks">
            {(
              [
                [false, "As in the photo"],
                [true, "Join into paragraphs"],
              ] as const
            ).map(([value, label]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={doc.joinLines === value}
                onClick={() => dispatch({ type: "joinLines", value })}
                className={cn(SEGMENT, doc.joinLines === value && "segment-active text-foreground")}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {doc.edited !== null
              ? "You've edited the text, so this applies to the next photo."
              : "Words split with a hyphen at a line's end are joined either way."}
          </p>
        </fieldset>

        <p className="text-xs text-muted-foreground max-lg:order-6">
          <span className="font-medium text-foreground">Recognised on your device. Photos and text never leave it.</span> Works best
          on a sharp, straight, well-lit photo of printed text; handwriting rarely reads well.
        </p>
      </div>

      <ResultPanel label="Recognised text" className="min-w-0 max-lg:order-4">
        <div className="grid gap-3">
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div className="grid min-w-0 gap-1">
              <SectionLabel>Text</SectionLabel>
              <p className="text-sm tabular" aria-live="polite">
                <StatusLine run={run} waiting={waiting} confidence={confidence} hasText={hasText} unread={unread} />
              </p>
            </div>
            {working && (
              <Button type="button" variant="outline" onClick={cancel} className="h-11 px-4 max-sm:w-full sm:h-8 sm:px-2.5">
                Cancel
              </Button>
            )}
          </div>
          {run.state === "working" && (
            <div
              role="progressbar"
              aria-label={run.progress.stage === "reading" ? "Recognising" : "Loading the engine"}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(run.progress.progress * 100)}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-300",
                  run.progress.stage === "reading" ? "bg-accent-500" : "bg-muted-foreground/40",
                )}
                style={{ width: `${Math.max(4, run.progress.progress * 100)}%` }}
              />
            </div>
          )}
          {run.state === "error" && (
            <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs break-words text-destructive">
              {run.message}
            </p>
          )}
          {(langsChanged || unread) && photo && run.state !== "error" && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-secondary/60 px-3 py-2">
              <p className="text-xs text-muted-foreground">
                {unread ? "This photo hasn't been read." : "Languages changed since this photo was read."}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => rerun(photo.rotation)}
                className="h-11 px-4 max-sm:w-full sm:h-7 sm:px-2.5"
              >
                {unread ? "Read it" : "Read again"}
              </Button>
            </div>
          )}
        </div>

        {!hasText && !photo && !working ? (
          <div className="grid justify-items-center gap-2 py-6 text-center">
            <TextT className="size-8 text-muted-foreground/60" />
            <p className="max-w-xs text-sm text-muted-foreground">
              The text from your photo shows up here, ready to edit, copy or save. Recognised on your device: photos and text never leave
              it.
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            <label htmlFor={`${uid}-text`} className="sr-only">
              Recognised text
            </label>
            <Textarea
              id={`${uid}-text`}
              value={text}
              onChange={(e) => dispatch({ type: "edit", text: e.target.value })}
              placeholder={working ? "Reading…" : "No text found yet."}
              rows={10}
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-h-48 leading-relaxed [overflow-wrap:anywhere] max-md:text-base lg:max-h-[36rem]"
            />
            <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
              <Button type="button" onClick={copy} disabled={!hasText} className="h-11 px-4 text-base sm:h-8 sm:px-2.5 sm:text-sm">
                <Copy />
                Copy
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => download(text, textFileName(firstName))}
                disabled={!hasText}
                className="h-11 px-4 text-base sm:h-8 sm:px-2.5 sm:text-sm"
              >
                <Download />
                Download .txt
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={clearAll}
                className="col-span-2 h-11 px-4 text-muted-foreground sm:ml-auto sm:h-8 sm:px-2.5"
              >
                Start over
              </Button>
            </div>

            {reading && reading.lines.length > 0 && (
              <div className="grid gap-2 border-t pt-3">
                <Toggle
                  checked={showUnsure}
                  onChange={setShowUnsure}
                  label={unsure > 0 ? `Show unsure words (${unsure})` : "Show unsure words"}
                  description="Marks words the engine wasn't sure about in the last photo, so you know what to check."
                />
                {showUnsure && <UnsureView lines={reading.lines} />}
              </div>
            )}
          </div>
        )}
      </ResultPanel>
    </div>
  )
}

function StatusLine({
  run,
  waiting,
  confidence,
  hasText,
  unread,
}: {
  run: Run
  waiting: number
  confidence: number | null
  hasText: boolean
  unread: boolean
}) {
  const more = waiting > 0 ? ` ${waiting} more waiting.` : ""
  if (run.state === "opening") return <>Opening the photo…{more}</>
  if (run.state === "working") {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Loader2Icon className="size-4 shrink-0 animate-spin text-text-accent motion-reduce:animate-none" />
        {run.progress.stage === "reading" ? `Recognising ${Math.round(run.progress.progress * 100)} %` : "Loading the engine…"}
        {more}
      </span>
    )
  }
  if (confidence !== null && !unread) {
    const verdict = confidence >= 85 ? "looks good" : confidence >= 65 ? "check it over" : "poor. Sideways? Rotate it; otherwise try a sharper photo"
    return (
      <>
        <span className="font-semibold">{confidence} %</span> confidence, {verdict}.
      </>
    )
  }
  if (run.state === "error") return <>Something went wrong.</>
  return <>{hasText ? "Edit the text as you like." : unread ? "Waiting to read." : "No text found."}</>
}

/** The last photo's words, the unsure ones marked. Read-only: edits go in the box above. */
function UnsureView({ lines }: { lines: OcrLine[] }) {
  return (
    <div className="max-h-80 overflow-auto rounded-lg border bg-field px-3 py-2 text-sm leading-relaxed [overflow-wrap:anywhere]">
      {lines.map((line, i) =>
        line.length === 0 ? (
          <div key={i} className="h-3" aria-hidden />
        ) : (
          <p key={i}>
            {line.map((word, j) => (
              <span key={j}>
                {j > 0 && " "}
                {word.confidence < UNSURE_BELOW ? (
                  <mark
                    className="rounded-sm bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-500/30"
                    title={`${Math.round(word.confidence)} % sure`}
                  >
                    {word.text}
                  </mark>
                ) : (
                  word.text
                )}
              </span>
            ))}
          </p>
        ),
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        <mark className="rounded-sm bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-500/30">Marked</mark> words are under{" "}
        {UNSURE_BELOW} % sure.
      </p>
    </div>
  )
}
