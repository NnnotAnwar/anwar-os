// Page side of the background remover: hands a downscaled photo to the worker
// (background.worker.ts) and gets the person's alpha matte back. There's no
// main-thread fallback: the page's CSP doesn't allow compiling WebAssembly.

export type CutRequest = { id: number; width: number; height: number; pixels: ArrayBuffer }
export type CutStatus = "loading" | "cutting"
export type CutReply =
  | { type: "ready" }
  | { type: "status"; id: number; status: CutStatus }
  | { type: "progress"; id: number; loaded: number; total: number }
  | { type: "done"; id: number; mask: Uint8Array; width: number; height: number }
  | { type: "error"; id: number; message: string }

export type Matte = { data: Uint8Array; width: number; height: number }
export type CutEvents = {
  onStatus?: (status: CutStatus) => void
  onProgress?: (loaded: number, total: number) => void
}

type Pending = CutEvents & { resolve: (matte: Matte) => void; reject: (error: Error) => void }

export const UNSUPPORTED = "This browser can't run the cut-out. Update it, or try a current Safari, Chrome or Firefox."

let worker: Worker | null = null
let nextId = 1
const pending = new Map<number, Pending>()

function failAll(message: string) {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(new Error(message))
  pending.clear()
}

function getWorker(): Worker {
  if (worker) return worker
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" || typeof WebAssembly === "undefined") {
    throw new Error(UNSUPPORTED)
  }
  try {
    worker = new Worker(new URL("./background.worker.ts", import.meta.url), { type: "module", name: "background-remover" })
  } catch {
    throw new Error(UNSUPPORTED)
  }
  worker.onmessage = (event: MessageEvent<CutReply>) => {
    const msg = event.data
    if (msg.type === "ready") return
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === "status") p.onStatus?.(msg.status)
    else if (msg.type === "progress") p.onProgress?.(msg.loaded, msg.total)
    else {
      pending.delete(msg.id)
      if (msg.type === "done") p.resolve({ data: msg.mask, width: msg.width, height: msg.height })
      else p.reject(new Error(msg.message))
    }
  }
  worker.onerror = (event) => {
    event.preventDefault()
    // A worker that dies here usually ran out of memory (or never started); a fresh one starts with the next photo.
    failAll(event.message ? "Couldn't cut out this photo. Try a smaller one." : UNSUPPORTED)
  }
  worker.onmessageerror = () => failAll("Couldn't cut out this photo.")
  return worker
}

/** Finds the person in an RGBA image (≤ MODEL_EDGE px) and returns their alpha matte at the model's resolution. */
export function cutOut(image: ImageData, events: CutEvents = {}): Promise<Matte> {
  return new Promise((resolve, reject) => {
    let w: Worker
    try {
      w = getWorker()
    } catch (error) {
      reject(error)
      return
    }
    const id = nextId++
    pending.set(id, { ...events, resolve, reject })
    const pixels = image.data.buffer as ArrayBuffer
    w.postMessage({ id, width: image.width, height: image.height, pixels } satisfies CutRequest, [pixels])
  })
}

/** Stops the worker and frees the model's memory (on leaving the page). */
export function releaseCutter() {
  failAll("Stopped")
}
