import {
  INDEXNOW_DEBOUNCE_MS,
  INDEXNOW_MAX_WAIT_MS,
  INDEXNOW_SIGNATURE_HEADERS,
  INDEXNOW_SYNC_PATH,
  indexNowApiSecret,
  indexNowEnabled,
} from "@/lib/indexnow"
import { signedHeaders } from "@/lib/signed-request"

// Content changes → one IndexNow sync, a little later. Every write that can
// change the public site (src/core/public-cache.ts: notes, projects, CV, /now,
// ideas, goals and habits on /now, links) calls queueIndexNowSync(). A burst of
// saves (autosave while editing an article) becomes a single sync, run
// INDEXNOW_DEBOUNCE_MS after the last one and never later than
// INDEXNOW_MAX_WAIT_MS after the first.
//
// The sync itself runs in a request of its own: web calls its signed
// /api/internal/indexnow/sync over loopback, so the cached public reads behave
// exactly as they do for /sitemap.xml, and the action that queued it never
// waits for, or fails because of, IndexNow. Nothing here throws.

export type IndexNowQueueOptions = {
  enabled: () => boolean
  send: () => Promise<void>
  debounceMs?: number
  maxWaitMs?: number
}

export class IndexNowQueue {
  private timer: ReturnType<typeof setTimeout> | null = null
  private firstAt: number | null = null

  constructor(private readonly options: IndexNowQueueOptions) {}

  /** Schedules (or pushes back) the next sync. */
  queue(now = Date.now()) {
    let enabled = false
    try {
      enabled = this.options.enabled()
    } catch {
      // Never let a check break the write that called us.
    }
    if (!enabled) return
    const { debounceMs = INDEXNOW_DEBOUNCE_MS, maxWaitMs = INDEXNOW_MAX_WAIT_MS } = this.options
    this.firstAt ??= now
    const due = Math.min(now + debounceMs, this.firstAt + maxWaitMs)
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.fire(), Math.max(0, due - now))
    // A pending sync must not keep a stopping server alive.
    this.timer.unref?.()
  }

  get pending() {
    return this.timer !== null
  }

  private async fire() {
    this.timer = null
    this.firstAt = null
    try {
      await this.options.send()
    } catch (error) {
      console.warn("indexnow: the queued sync didn't run", error)
    }
  }
}

/** Calls web's own sync endpoint over loopback, signed like deploy.sh does. */
export async function requestIndexNowSync(
  trigger: "content" | "deploy",
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const secret = indexNowApiSecret(env.BETTER_AUTH_SECRET)
  if (!secret) return
  const body = JSON.stringify({ trigger })
  const headers = signedHeaders(secret, { method: "POST", path: INDEXNOW_SYNC_PATH, body }, INDEXNOW_SIGNATURE_HEADERS)
  const response = await fetchImpl(`http://127.0.0.1:${env.PORT || 3000}${INDEXNOW_SYNC_PATH}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(60_000),
  })
  const text = (await response.text().catch(() => "")).slice(0, 300)
  if (!response.ok) console.warn(`indexnow: sync endpoint answered ${response.status} ${text}`)
}

// One queue per server process. Next may load this module in more than one
// bundle (Server Actions, route handlers), so it lives on globalThis.
const holder = globalThis as typeof globalThis & { __anwarIndexNowQueue?: IndexNowQueue }

/** Queue a sync after public content changed. Fire-and-forget; a no-op outside production on the real host. */
export function queueIndexNowSync() {
  holder.__anwarIndexNowQueue ??= new IndexNowQueue({ enabled: () => indexNowEnabled(), send: () => requestIndexNowSync("content") })
  holder.__anwarIndexNowQueue.queue()
}
