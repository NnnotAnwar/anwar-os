// The hash tool's worker: runs hash-wasm (WebAssembly isn't allowed on the
// page itself) and reads big files in chunks so memory stays flat. One job at a
// time; a newer job or a cancel stops the current one between chunks.
// Loaded by hash-client.ts.
import { FILE_CHUNK, createHashSet, type HashReply, type HashRequest, type HashSet } from "../lib/hash"

// The project's TypeScript lib is "dom" (adding "webworker" clashes with it), so type the bits used here.
const scope = self as unknown as {
  postMessage(message: HashReply): void
  onmessage: ((event: MessageEvent<HashRequest>) => void) | null
}
const post = (message: HashReply) => scope.postMessage(message)
const encoder = new TextEncoder()

/** The job that should be running; anything else stops at its next chunk. */
let current = 0
let queue: Promise<void> = Promise.resolve()

async function run(req: Extract<HashRequest, { type: "hash" }>) {
  if (req.id !== current) return
  let set: HashSet
  try {
    set = await createHashSet(req.algos, req.hmacKey)
  } catch (error) {
    console.error("hash tool:", error)
    post({ type: "error", id: req.id, message: "unavailable" })
    return
  }
  try {
    if (req.source.kind === "text") {
      set.update(encoder.encode(req.source.text))
    } else {
      const file = req.source.file
      const total = file.size
      let lastPost = 0
      for (let offset = 0; offset < total; offset += FILE_CHUNK) {
        const chunk = new Uint8Array(await file.slice(offset, offset + FILE_CHUNK).arrayBuffer())
        if (req.id !== current) return
        set.update(chunk)
        const now = performance.now()
        if (now - lastPost > 100) {
          lastPost = now
          post({ type: "progress", id: req.id, done: Math.min(total, offset + chunk.length), total })
        }
      }
    }
    post({ type: "done", id: req.id, results: set.digest() })
  } catch (error) {
    console.error("hash tool:", error)
    // Reading fails when the file changed or was removed after it was picked.
    post({ type: "error", id: req.id, message: req.source.kind === "file" ? "Couldn't read this file." : "Couldn't hash this." })
  }
}

scope.onmessage = (event: MessageEvent<HashRequest>) => {
  const req = event.data
  if (req.type === "cancel") {
    if (current === req.id) current = 0
    return
  }
  current = req.id
  queue = queue.then(() => run(req))
}

post({ type: "ready" })
