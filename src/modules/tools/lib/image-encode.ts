/**
 * Decode → resize → encode for one image, in the browser. Runs in the image
 * worker (components/image.worker.ts) with the jSquash WebAssembly encoders
 * (MozJPEG, libwebp, libavif), and on the main thread as a fallback with the
 * browser's own canvas encoders: the page's CSP has no 'wasm-unsafe-eval', so
 * WebAssembly only runs inside the worker.
 *
 * Re-encoding writes pixels only, so EXIF (GPS, camera, dates) never reaches
 * the output. Orientation is applied while decoding, so photos stay upright.
 */
import { formatInfo, targetDimensions, type OutputFormat } from "./image"

export type ConvertSettings = { format: OutputFormat; quality: number; maxEdge: number | null }
export type ConvertRequest = ConvertSettings & { id: number; file: Blob }
export type ConvertStage = "decoding" | "resizing" | "encoding"
/** "wasm" = jSquash (MozJPEG / libwebp / libavif); "browser" = canvas encoder. */
export type Encoder = "wasm" | "browser"
export type ConvertResult = {
  blob: Blob
  width: number
  height: number
  sourceWidth: number
  sourceHeight: number
  encoder: Encoder
  /** A small JPEG preview, so the page never decodes full-size images (phones run short of memory). */
  thumb: Blob
}

/** Worker → page messages. */
export type WorkerReply =
  | { type: "ready" }
  | { type: "stage"; id: number; stage: ConvertStage }
  | { type: "done"; id: number; result: ConvertResult }
  | { type: "error"; id: number; message: string }

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** An error whose message is fine to show as is. */
export class ConvertError extends Error {}

function makeCanvas(width: number, height: number): AnyCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height)
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  return canvas
}

function context(canvas: AnyCanvas): AnyContext {
  const ctx = canvas.getContext("2d") as AnyContext | null
  // Browsers return null (or a dead context) past their canvas size limit.
  if (!ctx) throw new ConvertError("Too large for this browser at this size. Pick a smaller size.")
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = "high"
  return ctx
}

/**
 * Draws `source` at the target size, halving in steps first when shrinking a
 * lot: one big jump aliases (moiré, jagged edges) in browsers that don't
 * mipmap.
 */
function drawScaled(ctx: AnyContext, source: CanvasImageSource, sw: number, sh: number, tw: number, th: number) {
  let src = source
  let w = sw
  let h = sh
  let previous: AnyCanvas | null = null
  while (w / 2 >= tw && h / 2 >= th) {
    w = Math.round(w / 2)
    h = Math.round(h / 2)
    const step = makeCanvas(w, h)
    context(step).drawImage(src, 0, 0, w, h)
    release(previous)
    previous = step
    src = step
  }
  ctx.drawImage(src, 0, 0, tw, th)
  release(previous)
}

/** Frees a canvas's pixels now rather than at the next GC (Safari counts canvas memory per tab). */
function release(canvas: AnyCanvas | null) {
  if (!canvas) return
  canvas.width = 0
  canvas.height = 0
}

const THUMB_EDGE = 192

async function thumbnail(canvas: AnyCanvas): Promise<Blob> {
  const { width, height } = targetDimensions(canvas.width, canvas.height, THUMB_EDGE)
  const small = makeCanvas(width, height)
  const ctx = context(small)
  ctx.fillStyle = "#fff"
  ctx.fillRect(0, 0, width, height)
  drawScaled(ctx, canvas, canvas.width, canvas.height, width, height)
  try {
    return await canvasEncode(small, "jpeg", 75)
  } finally {
    release(small)
  }
}

async function canvasEncode(canvas: AnyCanvas, format: OutputFormat, quality: number): Promise<Blob> {
  const { mime, label } = formatInfo(format)
  const q = Math.min(1, Math.max(0, quality / 100))
  const blob =
    "convertToBlob" in canvas
      ? await canvas.convertToBlob({ type: mime, quality: q })
      : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, q))
  // Browsers fall back to PNG for types they can't write (AVIF almost everywhere, WebP in older Safari).
  if (!blob || blob.type !== mime) throw new ConvertError(`This browser can't write ${label}. Try WebP or JPEG.`)
  return blob
}

async function wasmEncode(format: OutputFormat, data: ImageData, quality: number): Promise<ArrayBuffer> {
  switch (format) {
    case "jpeg": {
      const { default: encode } = await import("@jsquash/jpeg/encode.js")
      return encode(data, { quality })
    }
    case "webp": {
      const { default: encode } = await import("@jsquash/webp/encode.js")
      return encode(data, { quality })
    }
    case "avif": {
      const { encodeAvif } = await import("./avif-encode")
      return encodeAvif(data, quality)
    }
    case "png":
      throw new Error("PNG goes through the canvas encoder")
  }
}

export async function convertImage(
  req: ConvertRequest,
  { wasm, onStage }: { wasm: boolean; onStage?: (stage: ConvertStage) => void },
): Promise<ConvertResult> {
  onStage?.("decoding")
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(req.file, { imageOrientation: "from-image" })
  } catch {
    throw new ConvertError("Couldn't read this image. It may be damaged or in a format this browser can't open.")
  }

  const sourceWidth = bitmap.width
  const sourceHeight = bitmap.height
  const { width, height } = targetDimensions(sourceWidth, sourceHeight, req.maxEdge)

  onStage?.("resizing")
  const canvas = makeCanvas(width, height)
  try {
    const ctx = context(canvas)
    if (req.format === "jpeg") {
      // JPEG has no transparency: put see-through pixels on white, not black.
      ctx.fillStyle = "#fff"
      ctx.fillRect(0, 0, width, height)
    }
    drawScaled(ctx, bitmap, sourceWidth, sourceHeight, width, height)
  } finally {
    bitmap.close()
  }

  onStage?.("encoding")
  try {
    const { blob, encoder } = await encode(canvas, req, wasm)
    const thumb = await thumbnail(canvas)
    return { blob, thumb, width, height, sourceWidth, sourceHeight, encoder }
  } finally {
    release(canvas)
  }
}

async function encode(canvas: AnyCanvas, req: ConvertRequest, wasm: boolean): Promise<{ blob: Blob; encoder: Encoder }> {
  if (wasm && req.format !== "png") {
    try {
      const data = context(canvas).getImageData(0, 0, canvas.width, canvas.height)
      const buffer = await wasmEncode(req.format, data, req.quality)
      return { blob: new Blob([buffer], { type: formatInfo(req.format).mime }), encoder: "wasm" }
    } catch (error) {
      if (error instanceof ConvertError) throw error
      // WebAssembly blocked or out of memory: the browser's encoder is the next best thing.
      console.warn("image converter: WebAssembly encoder failed, using the browser's", error)
    }
  }
  return { blob: await canvasEncode(canvas, req.format, req.quality), encoder: "browser" }
}
