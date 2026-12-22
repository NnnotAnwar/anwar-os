/**
 * A request body as text, or null when it is larger than `maxBytes`.
 *
 * Content-Length alone isn't enough: a chunked request has none, and
 * `request.text()` would buffer the whole body, however large, before anything
 * could measure it. This reads the stream and stops (cancelling it) as soon as
 * the limit is passed. Pure web APIs, unit-tested in read-body.test.ts.
 */
export async function readBodyText(request: Request, maxBytes: number): Promise<string | null> {
  const bytes = await readBodyBytes(request, maxBytes)
  return bytes === null ? null : new TextDecoder().decode(bytes)
}

/** The same, as bytes (for a form body, parsed afterwards). */
export async function readBodyBytes(request: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(request.headers.get("content-length") ?? 0)
  if (declared > maxBytes) return null
  if (!request.body) return new Uint8Array()

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.byteLength
  }
  return out
}
