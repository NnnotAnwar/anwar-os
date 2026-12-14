// The background remover's worker: runs the portrait-matting model (MODNet via
// transformers.js and ONNX Runtime WebAssembly) on one photo per message and
// returns its alpha matte. It lives in a worker because pages may not compile
// WebAssembly under this site's CSP (workers from /_next/static get none).
// Everything it loads comes from this site: the runtime and the model are put
// in public/bg-model/ by scripts/bg-model-assets.mjs. Loaded by background-client.ts.
import { AutoModel, AutoProcessor, env, RawImage, type PreTrainedModel, type Processor } from "@huggingface/transformers"
import model from "../lib/background-model.json"
import type { CutReply, CutRequest } from "./background-client"

// The project's TypeScript lib is "dom" (adding "webworker" clashes with it), so type the bits used here.
const scope = self as unknown as {
  postMessage(message: CutReply, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<CutRequest>) => void) | null
  location: Location
}
const post = (message: CutReply, transfer?: Transferable[]) => scope.postMessage(message, transfer)

env.allowRemoteModels = false
env.allowLocalModels = true
env.localModelPath = "/bg-model/models/"

const RUNTIME_WASM = "ort-wasm-simd-threaded.wasm"
const RUNTIME_MJS = "ort-wasm-simd-threaded.mjs"
/** The runtime's .wasm unpacked; its download is gzipped, so the response has no usable length. */
const RUNTIME_BYTES_ESTIMATE = 14_300_000
const MODEL_BYTES = model.files.reduce((sum, f) => sum + f.size, 0)

class MissingAssets extends Error {}

/** Reads a response body, reporting bytes as they arrive. */
async function readAll(response: Response, count: (n: number) => void): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer())
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
    count(value.byteLength)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.byteLength
  }
  return out
}

/** The runtime's .wasm, from the Cache API when it's there (paths carry the version, so entries never go stale). */
async function runtimeBinary(url: string, count: (n: number) => void): Promise<Uint8Array> {
  const cache = typeof caches === "undefined" ? null : await caches.open(env.cacheKey).catch(() => null)
  const hit = await cache?.match(url)
  if (hit) {
    const bytes = new Uint8Array(await hit.arrayBuffer())
    count(bytes.byteLength)
    return bytes
  }
  const response = await fetch(url)
  if (!response.ok) throw new MissingAssets(`${url}: ${response.status}`)
  const bytes = await readAll(response, count)
  await cache?.put(url, new Response(bytes.slice(), { headers: { "Content-Type": "application/wasm" } })).catch(() => {})
  return bytes
}

type Loaded = { model: PreTrainedModel; processor: Processor }
let loading: Promise<Loaded> | null = null
/** Bytes of the runtime and the model received so far, for the progress bar. */
let onBytes: (n: number) => void = () => {}

// Count the model's bytes as transformers.js fetches them. (Its own
// progress_callback would first fetch each file once more just to read its size.)
env.fetch = async (input: string | URL, init?: RequestInit) => {
  const response = await fetch(input, init)
  if (!response.ok || !response.body) return response
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        onBytes(chunk.byteLength)
        controller.enqueue(chunk)
      },
    }),
  )
  return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers })
}

function load(id: number): Promise<Loaded> {
  loading ??= (async () => {
    let loaded = 0
    const total = RUNTIME_BYTES_ESTIMATE + MODEL_BYTES
    let lastPost = 0
    onBytes = (n) => {
      loaded += n
      const now = performance.now()
      if (now - lastPost < 100) return
      lastPost = now
      post({ type: "progress", id, loaded: Math.min(loaded, total), total })
    }

    const onnx = env.backends.onnx
    const version = onnx.versions?.web
    if (!onnx.wasm || !version) throw new Error("ONNX Runtime Web isn't available")
    const base = new URL(`/bg-model/${version}/`, scope.location.origin).href
    onnx.wasm.numThreads = 1 // no cross-origin isolation here, so no threads anyway
    onnx.wasm.proxy = false
    onnx.wasm.wasmPaths = { mjs: base + RUNTIME_MJS }
    onnx.wasm.wasmBinary = await runtimeBinary(base + RUNTIME_WASM, (n) => onBytes(n))

    const name = `${model.name}/${model.revision}`
    const [m, processor] = await Promise.all([
      AutoModel.from_pretrained(name, { dtype: model.dtype as "q8", device: "wasm" }),
      AutoProcessor.from_pretrained(name),
    ])
    onBytes = () => {}
    return { model: m, processor }
  })()
  loading.catch(() => {
    loading = null // try again with the next photo
  })
  return loading
}

scope.onmessage = async (event: MessageEvent<CutRequest>) => {
  const { id, width, height, pixels } = event.data
  try {
    post({ type: "status", id, status: "loading" })
    const { model: m, processor } = await load(id)
    post({ type: "status", id, status: "cutting" })
    const image = new RawImage(new Uint8ClampedArray(pixels), width, height, 4)
    const { pixel_values } = await processor(image)
    const { output } = await m({ input: pixel_values })
    const [, , mh, mw] = output.dims as number[]
    const values = output.data as Float32Array
    const mask = new Uint8Array(mw! * mh!)
    for (let i = 0; i < mask.length; i++) mask[i] = Math.round(Math.min(1, Math.max(0, values[i]!)) * 255)
    output.dispose?.()
    pixel_values.dispose?.()
    post({ type: "done", id, mask, width: mw!, height: mh! }, [mask.buffer])
  } catch (error) {
    console.error("background remover:", error)
    const missing = error instanceof MissingAssets || (error instanceof Error && /not found locally|404/.test(error.message))
    post({
      type: "error",
      id,
      message: missing
        ? "The cut-out model isn't available on this site right now. Try again later."
        : error instanceof Error && /memory|allocation/i.test(error.message)
          ? "Ran out of memory. Close other tabs and try again."
          : "Couldn't cut out this photo.",
    })
  }
}

post({ type: "ready" })
