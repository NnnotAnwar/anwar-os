// The image converter's worker: decodes, resizes and encodes one image per
// message so the page stays responsive. Loaded by image-convert-client.ts.
import { ConvertError, convertImage, type ConvertRequest, type WorkerReply } from "../lib/image-encode"

// The project's TypeScript lib is "dom" (adding "webworker" clashes with it), so type the bits used here.
const scope = self as unknown as {
  postMessage(message: WorkerReply): void
  onmessage: ((event: MessageEvent<ConvertRequest>) => void) | null
}
const post = (message: WorkerReply) => scope.postMessage(message)

scope.onmessage = async (event: MessageEvent<ConvertRequest>) => {
  const req = event.data
  try {
    const result = await convertImage(req, { wasm: true, onStage: (stage) => post({ type: "stage", id: req.id, stage }) })
    post({ type: "done", id: req.id, result })
  } catch (error) {
    const message = error instanceof ConvertError ? error.message : "Couldn't convert this image."
    if (!(error instanceof ConvertError)) console.error("image converter:", error)
    post({ type: "error", id: req.id, message })
  }
}

post({ type: "ready" })
