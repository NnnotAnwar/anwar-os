// Page side of the SVG optimizer: sends one SVG at a time to the worker
// (svg.worker.ts). When a module worker can't start, svgo is loaded on the main
// thread instead. A run that takes too long (a pathological file) stops the
// worker so the next one starts fresh.
import { optimizeSvg, type OptimizeResult, type SvgOptions, type SvgoOptimize } from "../lib/svg"

export type SvgRequest = { id: number; input: string; options: SvgOptions; name: string }
export type SvgReply = { id: number; result: OptimizeResult }

const TIMEOUT_MS = 20_000

let worker: Worker | null = null
let unavailable = false
let nextId = 1
const pending = new Map<number, { resolve: (result: OptimizeResult) => void; req: SvgRequest; timer: ReturnType<typeof setTimeout> }>()

let mainThreadSvgo: Promise<SvgoOptimize> | undefined
function onMainThread(req: SvgRequest): Promise<OptimizeResult> {
  mainThreadSvgo ??= import("svgo/browser").then((m) => m.optimize as unknown as SvgoOptimize)
  return mainThreadSvgo.then(
    (optimize) => optimizeSvg(optimize, req.input, req.options, req.name),
    (): OptimizeResult => {
      mainThreadSvgo = undefined
      return { ok: false, error: "Couldn't load the optimizer. Check the connection and try again." }
    },
  )
}

function settle(id: number, result: OptimizeResult) {
  const p = pending.get(id)
  if (!p) return
  clearTimeout(p.timer)
  pending.delete(id)
  p.resolve(result)
}

function crash(reason: string, retry: boolean) {
  worker?.terminate()
  worker = null
  const waiting = [...pending.values()]
  for (const p of waiting) clearTimeout(p.timer)
  pending.clear()
  if (retry) {
    // The worker never started (no module workers, or its script failed to load): use the main thread from now on.
    unavailable = true
    console.warn(`svg optimizer: worker unavailable (${reason}), optimizing on the main thread`)
    for (const p of waiting) onMainThread(p.req).then(p.resolve)
  } else {
    for (const p of waiting) p.resolve({ ok: false, error: reason })
  }
}

let answered = false
function getWorker(): Worker | null {
  if (unavailable) return null
  if (worker) return worker
  if (typeof Worker === "undefined") {
    unavailable = true
    return null
  }
  try {
    worker = new Worker(new URL("./svg.worker.ts", import.meta.url), { type: "module", name: "svg-optimizer" })
  } catch {
    unavailable = true
    return null
  }
  worker.onmessage = (event: MessageEvent<SvgReply>) => {
    answered = true
    settle(event.data.id, event.data.result)
  }
  worker.onerror = (event) => {
    event.preventDefault()
    // Before its first answer an error means the worker couldn't start; after, that it crashed on one file.
    crash(answered ? "The optimizer crashed on this SVG." : event.message || "error", !answered)
  }
  worker.onmessageerror = () => crash("The optimizer crashed on this SVG.", false)
  return worker
}

/** Optimizes one SVG, off the main thread when the browser allows. Never rejects. */
export function optimizeInBackground(input: string, options: SvgOptions, name: string): Promise<OptimizeResult> {
  const req: SvgRequest = { id: nextId++, input, options, name }
  const w = getWorker()
  if (!w) return onMainThread(req)
  return new Promise((resolve) => {
    const timer = setTimeout(
      () => crash("This SVG took too long to optimize. Try turning multipass off.", false),
      TIMEOUT_MS,
    )
    pending.set(req.id, { resolve, req, timer })
    w.postMessage(req)
  })
}

/** Frees the worker (on leaving the page). */
export function releaseOptimizer() {
  worker?.terminate()
  worker = null
  answered = false
  for (const p of pending.values()) {
    clearTimeout(p.timer)
    p.resolve({ ok: false, error: "Stopped" })
  }
  pending.clear()
}
