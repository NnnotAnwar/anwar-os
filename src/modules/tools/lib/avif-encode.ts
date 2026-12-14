/**
 * AVIF encoding with jSquash's single-threaded libavif build.
 *
 * `@jsquash/avif/encode.js` picks a multithreaded build when the browser has
 * Wasm threads, and that build starts a worker that imports itself. Turbopack's
 * production build never finishes on that cycle. Threads need a
 * cross-origin-isolated page (COOP/COEP), which this site isn't, so the
 * threaded build could never run here anyway.
 */
import type { AVIFModule } from "@jsquash/avif/codec/enc/avif_enc"
import { defaultOptions } from "@jsquash/avif/meta.js"
import { initEmscriptenModule } from "@jsquash/avif/utils.js"

let encoder: Promise<AVIFModule> | null = null

export async function encodeAvif(data: ImageData, quality: number): Promise<ArrayBuffer> {
  encoder ??= import("@jsquash/avif/codec/enc/avif_enc.js").then(
    (factory) => initEmscriptenModule(factory.default) as Promise<AVIFModule>,
  )
  const avif = await encoder
  const output = avif.encode(new Uint8Array(data.data.buffer), data.width, data.height, { ...defaultOptions, quality })
  if (!output) throw new Error("AVIF encoding failed")
  return output.buffer as ArrayBuffer
}
