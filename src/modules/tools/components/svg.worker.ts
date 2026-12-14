// The SVG optimizer's worker: runs svgo (~190 KB, loaded with this worker the
// first time something is optimized) off the main thread so typing stays smooth.
// Loaded by svg-optimize-client.ts.
import { optimize } from "svgo/browser"
import { optimizeSvg, type SvgoOptimize } from "../lib/svg"
import type { SvgReply, SvgRequest } from "./svg-optimize-client"

// The project's TypeScript lib is "dom" (adding "webworker" clashes with it), so type the bits used here.
const scope = self as unknown as {
  postMessage(message: SvgReply): void
  onmessage: ((event: MessageEvent<SvgRequest>) => void) | null
}

scope.onmessage = (event: MessageEvent<SvgRequest>) => {
  const { id, input, options, name } = event.data
  try {
    scope.postMessage({ id, result: optimizeSvg(optimize as unknown as SvgoOptimize, input, options, name) })
  } catch (error) {
    console.error("svg optimizer:", error)
    scope.postMessage({ id, result: { ok: false, error: "Couldn't optimize this SVG." } })
  }
}
