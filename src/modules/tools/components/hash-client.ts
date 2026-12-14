// Page side of the hash tool: sends jobs to hash.worker.ts. When the worker
// can't start (or can't run WebAssembly), falls back to the browser's own Web
// Crypto on the main thread, which covers the SHA family and HMAC-SHA256 only.
import { ALGO_BY_ID, type HashAlgo, type HashReply, type HashRequest, type HashResult, type HashSource } from "../lib/hash"

export type HashJob = { source: HashSource; algos: HashAlgo[]; hmacKey: string }
export type HashOutcome = { results: HashResult[]; /** Algorithms this browser couldn't run. */ skipped: HashAlgo[] }
export type Running = { promise: Promise<HashOutcome>; cancel: () => void }

type Pending = {
  job: HashJob
  resolve: (outcome: HashOutcome) => void
  reject: (error: Error) => void
  onProgress?: (done: number, total: number) => void
}

/** The main-thread fallback reads the whole file into memory; past this it says no. */
const FALLBACK_MAX_BYTES = 512 * 1024 * 1024

let worker: Worker | null = null
let ready = false
/** Set once the worker failed: every later job goes the Web Crypto way. */
let unavailable = false
let nextId = 0
const pending = new Map<number, Pending>()

export class CancelledError extends Error {
  constructor() {
    super("Cancelled")
  }
}

async function webCryptoHash(job: HashJob): Promise<HashOutcome> {
  const data =
    job.source.kind === "text"
      ? new TextEncoder().encode(job.source.text)
      : job.source.file.size > FALLBACK_MAX_BYTES
        ? null
        : new Uint8Array(await job.source.file.arrayBuffer())
  if (!data) throw new Error("This browser can only hash files up to 512 MB here.")
  const results: HashResult[] = []
  const skipped: HashAlgo[] = []
  for (const algo of job.algos) {
    const name = ALGO_BY_ID[algo].webCrypto
    if (!name) {
      skipped.push(algo)
      continue
    }
    let digest: ArrayBuffer
    if (algo === "hmac-sha256") {
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(job.hmacKey),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      )
      digest = await crypto.subtle.sign("HMAC", key, data)
    } else {
      digest = await crypto.subtle.digest(name, data)
    }
    results.push({ algo, bytes: new Uint8Array(digest) })
  }
  return { results, skipped }
}

function fallBack(reason: string) {
  worker?.terminate()
  worker = null
  ready = false
  unavailable = true
  console.warn(`hash tool: worker unavailable (${reason}), using Web Crypto`)
  const waiting = [...pending.values()]
  pending.clear()
  for (const p of waiting) webCryptoHash(p.job).then(p.resolve, p.reject)
}

function getWorker(): Worker | null {
  if (unavailable) return null
  if (worker) return worker
  if (typeof Worker === "undefined") {
    unavailable = true
    return null
  }
  try {
    worker = new Worker(new URL("./hash.worker.ts", import.meta.url), { type: "module", name: "hash" })
  } catch {
    unavailable = true
    return null
  }
  worker.onmessage = (event: MessageEvent<HashReply>) => {
    const msg = event.data
    if (msg.type === "ready") {
      ready = true
      return
    }
    const p = pending.get(msg.id)
    if (!p) return
    if (msg.type === "progress") {
      p.onProgress?.(msg.done, msg.total)
      return
    }
    if (msg.type === "error" && msg.message === "unavailable") {
      // The worker runs but WebAssembly doesn't: hand everything to Web Crypto.
      fallBack("no WebAssembly")
      return
    }
    pending.delete(msg.id)
    if (msg.type === "done") p.resolve({ results: msg.results, skipped: [] })
    else p.reject(new Error(msg.message))
  }
  worker.onerror = (event) => {
    event.preventDefault()
    if (!ready) fallBack(event.message || "error")
    else {
      // Crashed mid-job: fail what was waiting; the next job starts a fresh worker.
      worker?.terminate()
      worker = null
      ready = false
      for (const p of pending.values()) p.reject(new Error("Hashing stopped unexpectedly. Try again."))
      pending.clear()
    }
  }
  worker.onmessageerror = () => fallBack("message error")
  return worker
}

/** Hashes text or a file with every algorithm given, off the main thread when the browser allows. */
export function startHash(job: HashJob, onProgress?: (done: number, total: number) => void): Running {
  const id = ++nextId
  const w = getWorker()
  if (!w) {
    let cancelled = false
    const promise = webCryptoHash(job).then((outcome) => {
      if (cancelled) throw new CancelledError()
      return outcome
    })
    return { promise, cancel: () => (cancelled = true) }
  }
  let rejectIt: (error: Error) => void = () => {}
  const promise = new Promise<HashOutcome>((resolve, reject) => {
    rejectIt = reject
    pending.set(id, { job, resolve, reject, onProgress })
    const message: HashRequest = { type: "hash", id, ...job }
    w.postMessage(message)
  })
  return {
    promise,
    cancel() {
      if (!pending.delete(id)) return
      worker?.postMessage({ type: "cancel", id } satisfies HashRequest)
      rejectIt(new CancelledError())
    },
  }
}

/** Frees the worker (on leaving the page). */
export function releaseHasher() {
  worker?.terminate()
  worker = null
  ready = false
  for (const p of pending.values()) p.reject(new CancelledError())
  pending.clear()
}
