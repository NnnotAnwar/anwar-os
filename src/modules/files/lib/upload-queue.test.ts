import { describe, expect, it, vi } from "vitest"
import { createUploadQueue, type UploadDeps } from "./upload-queue"

/** A deferred: settle it from the test. */
function later<T = void>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = () => new Promise((r) => setTimeout(r, 0))
const pdf = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "application/pdf" })

/** Storage that waits for the test: each PUT is held until released, or rejects once aborted. */
function fakeDeps() {
  const puts = new Map<string, ReturnType<typeof later<void>>>()
  const confirmResults: ({ ok: true } | { ok: false; error: string })[] = []
  const deps: UploadDeps = {
    prepare: vi.fn(async ({ name }) => ({ ok: true as const, value: { url: `put:${name}`, key: `k/${name}`, mime: "application/pdf" } })),
    put: vi.fn((url: string, file: File, _mime: string, onProgress: (n: number) => void, signal: AbortSignal) => {
      const d = later<void>()
      puts.set(file.name, d)
      signal.addEventListener("abort", () => d.reject(new Error("aborted")))
      onProgress(Math.floor(file.size / 2))
      return d.promise
    }),
    confirm: vi.fn(async () => confirmResults.shift() ?? { ok: true as const }),
    settled: vi.fn(),
  }
  return { deps, puts, confirmResults }
}

describe("upload queue", () => {
  it("keeps every file's folder, whichever folder is open later", async () => {
    const { deps, puts } = fakeDeps()
    const q = createUploadQueue(deps)
    q.add([pdf("a.pdf")], "f1", "Taxes")
    q.add([pdf("b.pdf")], null, "Files")
    await tick()
    expect(q.snapshot().map((u) => [u.name, u.folderName, u.status])).toEqual([
      ["a.pdf", "Taxes", "uploading"],
      ["b.pdf", "Files", "uploading"],
    ])
    puts.get("a.pdf")!.resolve()
    puts.get("b.pdf")!.resolve()
    await tick()
    expect(deps.confirm).toHaveBeenCalledWith({ key: "k/a.pdf", name: "a.pdf", folderId: "f1" })
    expect(deps.confirm).toHaveBeenCalledWith({ key: "k/b.pdf", name: "b.pdf", folderId: null })
    expect(q.snapshot().every((u) => u.status === "done")).toBe(true)
    expect(deps.settled).toHaveBeenCalledExactlyOnceWith({ done: 2, failed: 0 })
    expect(q.busy()).toBe(false)
  })

  it("runs three at a time; the rest wait", async () => {
    const { deps } = fakeDeps()
    const q = createUploadQueue(deps)
    q.add(["1", "2", "3", "4"].map((n) => pdf(`${n}.pdf`)), null, "Files")
    await tick()
    expect(q.snapshot().map((u) => u.status)).toEqual(["uploading", "uploading", "uploading", "queued"])
  })

  it("cancels a waiting file and one on its way; neither counts as failed", async () => {
    const { deps, puts } = fakeDeps()
    const q = createUploadQueue(deps, 1)
    q.add([pdf("a.pdf"), pdf("b.pdf")], null, "Files")
    await tick()
    const [a, b] = q.snapshot()
    q.cancel(b!.id)
    expect(q.snapshot().map((u) => u.name)).toEqual(["a.pdf"])
    q.cancel(a!.id)
    await tick()
    expect(q.snapshot()).toEqual([])
    expect(puts.size).toBe(1)
    expect(deps.confirm).not.toHaveBeenCalled()
    expect(deps.settled).toHaveBeenCalledExactlyOnceWith({ done: 0, failed: 0 })
  })

  it("retries a failed file with the same bytes and folder", async () => {
    const { deps, puts, confirmResults } = fakeDeps()
    confirmResults.push({ ok: false, error: "Not saved." })
    const q = createUploadQueue(deps)
    q.add([pdf("a.pdf")], "f1", "Taxes")
    await tick()
    puts.get("a.pdf")!.resolve()
    await tick()
    const [failed] = q.snapshot()
    expect(failed).toMatchObject({ status: "error", error: "Not saved.", retryable: true })
    expect(deps.settled).toHaveBeenLastCalledWith({ done: 0, failed: 1 })

    q.retry(failed!.id)
    expect(q.snapshot()[0]).toMatchObject({ status: "queued", loaded: 0, error: undefined })
    await tick()
    puts.get("a.pdf")!.resolve()
    await tick()
    expect(q.snapshot()[0]).toMatchObject({ status: "done", folderId: "f1" })
    expect(deps.settled).toHaveBeenLastCalledWith({ done: 1, failed: 0 })
  })

  it("refuses a file that's too big before it starts, with no retry", async () => {
    const { deps } = fakeDeps()
    const q = createUploadQueue(deps)
    const huge = pdf("huge.pdf", 1)
    Object.defineProperty(huge, "size", { value: 200 * 1024 * 1024 })
    q.add([huge], null, "Files")
    const [row] = q.snapshot()
    expect(row).toMatchObject({ status: "error", retryable: false })
    q.retry(row!.id)
    expect(q.snapshot()[0]!.status).toBe("error")
    expect(deps.prepare).not.toHaveBeenCalled()
  })

  it("can't cancel once the bytes are in storage", async () => {
    const { deps, puts } = fakeDeps()
    const confirmed = later<{ ok: true }>()
    deps.confirm = vi.fn(() => confirmed.promise)
    const q = createUploadQueue(deps)
    q.add([pdf("a.pdf")], null, "Files")
    await tick()
    puts.get("a.pdf")!.resolve()
    await tick()
    const [row] = q.snapshot()
    expect(row!.status).toBe("saving")
    q.cancel(row!.id)
    confirmed.resolve({ ok: true })
    await tick()
    expect(q.snapshot()[0]!.status).toBe("done")
  })

  it("clears finished rows, and new files push them out", async () => {
    const { deps, puts } = fakeDeps()
    const q = createUploadQueue(deps)
    q.add([pdf("a.pdf")], null, "Files")
    await tick()
    puts.get("a.pdf")!.resolve()
    await tick()
    q.add([pdf("b.pdf")], null, "Files")
    expect(q.snapshot().map((u) => u.name)).toEqual(["b.pdf"])
    await tick()
    puts.get("b.pdf")!.resolve()
    await tick()
    q.clear()
    expect(q.snapshot()).toEqual([])
  })
})
