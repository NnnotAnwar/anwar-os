import { describe, expect, it } from "vitest"
import { readBodyText } from "./read-body"

/** A body sent in chunks with no Content-Length, like `Transfer-Encoding: chunked`. */
function chunked(chunks: string[], onPull?: () => void): Request {
  const encoder = new TextEncoder()
  let i = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      onPull?.()
      if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]))
      else controller.close()
    },
  })
  return new Request("http://x.test/", { method: "POST", body: stream, duplex: "half" } as RequestInit)
}

describe("readBodyText", () => {
  it("returns the body under the limit", async () => {
    expect(await readBodyText(new Request("http://x.test/", { method: "POST", body: "héllo" }), 64)).toBe("héllo")
  })

  it("returns an empty string with no body", async () => {
    expect(await readBodyText(new Request("http://x.test/"), 64)).toBe("")
  })

  it("refuses a declared Content-Length over the limit without reading", async () => {
    const request = new Request("http://x.test/", { method: "POST", body: "x", headers: { "content-length": "1000" } })
    expect(await readBodyText(request, 64)).toBeNull()
    expect(request.bodyUsed).toBe(false)
  })

  it("stops reading a chunked body as soon as it passes the limit", async () => {
    let pulls = 0
    const request = chunked(Array.from({ length: 1000 }, () => "x".repeat(100)), () => pulls++)
    expect(await readBodyText(request, 1000)).toBeNull()
    expect(pulls).toBeLessThan(20)
  })

  it("keeps multi-byte characters split across chunks intact", async () => {
    const bytes = new TextEncoder().encode("čau")
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 1))
        controller.enqueue(bytes.slice(1))
        controller.close()
      },
    })
    const request = new Request("http://x.test/", { method: "POST", body: stream, duplex: "half" } as RequestInit)
    expect(await readBodyText(request, 64)).toBe("čau")
  })
})
