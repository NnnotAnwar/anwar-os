import type { Level } from "./server"

// What Ops → Server → Search engines shows about IndexNow (src/modules/ops/
// indexnow.ts writes it). Pure, shared by the server and the tile.

export type IndexNowRun = {
  at: string
  trigger: "deploy" | "content"
  status: "ok" | "failed"
  httpStatus: number | null
  /** What the status means, in words. */
  statusText: string
  urlCount: number
  paths: string[]
  error: string | null
}

export type IndexNowState = {
  /** Production on the real host (otherwise nothing is ever sent from here). */
  enabled: boolean
  keyPath: string
  latest: IndexNowRun | null
  /** The newest accepted run, when the latest failed. */
  lastOk: IndexNowRun | null
  /** URLs IndexNow has been told about. */
  tracked: number
}

/**
 * OK once the last submission was accepted. A refused key or request (400,
 * 403, 422) needs a look; a 429 or no answer will sort itself out on the next
 * run, so it's only worth watching. Nothing sent yet: unknown.
 */
export function indexNowLevel(state: IndexNowState): Level {
  const { latest } = state
  if (!latest) return "unknown"
  if (latest.status === "ok") return "ok"
  return latest.httpStatus === 429 || latest.httpStatus === null || latest.httpStatus >= 500 ? "warn" : "bad"
}

export const triggerText = (trigger: IndexNowRun["trigger"]) => (trigger === "deploy" ? "after a deploy" : "after a content change")

/** "/tools/qr, /writing/x and 10 more". */
export function sentPaths(run: IndexNowRun, show = 3): string {
  const shown = run.paths.slice(0, show).join(", ")
  const more = run.urlCount - Math.min(show, run.paths.length)
  return more > 0 ? `${shown} and ${more} more` : shown
}
