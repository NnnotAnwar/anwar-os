// Page side of the image converter: sends one image at a time to the worker
// (image.worker.ts) and falls back to converting on the main thread with the
// browser's canvas encoders when the worker can't start (no module workers or
// OffscreenCanvas, as in Safari before 16.4).
import { convertImage, type ConvertRequest, type ConvertResult, type ConvertStage, type WorkerReply } from "../lib/image-encode"

type Pending = {
  resolve: (result: ConvertResult) => void
  reject: (error: Error) => void
  onStage?: (stage: ConvertStage) => void
  req: ConvertRequest
}

let worker: Worker | null = null
let ready = false
/** Set once the worker failed to start: every later image goes the main-thread way. */
let unavailable = false
const pending = new Map<number, Pending>()

function mainThread(req: ConvertRequest, onStage?: (stage: ConvertStage) => void) {
  return convertImage(req, { wasm: false, onStage })
}

function fail(reason: string) {
  worker?.terminate()
  worker = null
  const waiting = [...pending.values()]
  pending.clear()
  if (!ready) {
    // Never started: redo the waiting images here instead.
    unavailable = true
    console.warn(`image converter: worker unavailable (${reason}), converting on the main thread`)
    for (const p of waiting) mainThread(p.req, p.onStage).then(p.resolve, p.reject)
  } else {
    // Crashed mid-image (usually out of memory). A fresh worker starts with the next image.
    for (const p of waiting) p.reject(new Error("Ran out of memory on this image. Pick a smaller size."))
  }
  ready = false
}

function getWorker(): Worker | null {
  if (unavailable) return null
  if (worker) return worker
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") {
    unavailable = true
    return null
  }
  try {
    worker = new Worker(new URL("./image.worker.ts", import.meta.url), { type: "module", name: "image-converter" })
  } catch {
    unavailable = true
    return null
  }
  worker.onmessage = (event: MessageEvent<WorkerReply>) => {
    const msg = event.data
    if (msg.type === "ready") {
      ready = true
      return
    }
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === "stage") p.onStage?.(msg.stage)
    else {
      pending.delete(msg.id)
      if (msg.type === "done") p.resolve(msg.result)
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (event) => {
    event.preventDefault()
    fail(event.message || "error")
  }
  worker.onmessageerror = () => fail("message error")
  return worker
}

/** Converts one image, off the main thread when the browser allows. */
export function convertInBackground(req: ConvertRequest, onStage?: (stage: ConvertStage) => void): Promise<ConvertResult> {
  const w = getWorker()
  if (!w) return mainThread(req, onStage)
  return new Promise((resolve, reject) => {
    pending.set(req.id, { resolve, reject, onStage, req })
    w.postMessage(req)
  })
}

/** Frees the worker and its encoders' memory (on leaving the page). */
export function releaseConverter() {
  worker?.terminate()
  worker = null
  ready = false
  for (const p of pending.values()) p.reject(new Error("Stopped"))
  pending.clear()
}
