import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation"
import { toast } from "sonner"
import { markStale } from "./stale-page"

/**
 * Keeps only the local (optimistic) entries whose write is still under way.
 * Once a write has finished, the next server data already includes it, so the
 * entry has to go: the tasks page switches views without remounting (and a
 * kept-alive page comes back as it was), and a leftover "hidden" or "leaving"
 * flag kept a just-completed task out of Done, or a restored one out of Today,
 * until a reload.
 */
export function keepBusy<T>(entries: Record<string, T>, busy: ReadonlySet<string>): Record<string, T> {
  const kept = Object.fromEntries(Object.entries(entries).filter(([id]) => busy.has(id)))
  return Object.keys(kept).length === Object.keys(entries).length ? entries : kept
}

export function keepBusyIds(ids: ReadonlySet<string>, busy: ReadonlySet<string>): ReadonlySet<string> {
  const kept = new Set([...ids].filter((id) => busy.has(id)))
  return kept.size === ids.size ? ids : kept
}

export type ActionFailure = { ok: false; error: string }

/** What a server action that threw says: the request didn't get through, or the server failed. */
export const ACTION_THREW = "That didn't go through. Check your connection and try again."

/**
 * What a server action says when the server doesn't know it: the page was
 * loaded before a deploy, and trying again from it can never work. The app
 * shell shows a Reload button (StaleBanner), as an installed app has none.
 */
export const ACTION_STALE = "anwar.os was just updated. Reload the page and try again."

/** The message for a server action that threw. */
export function threwMessage(error: unknown) {
  if (!unstable_isUnrecognizedActionError(error)) return ACTION_THREW
  markStale()
  return ACTION_STALE
}

/**
 * Runs a server action so that a throw comes back as a failed result. An
 * action awaited inside startTransition that throws (no network, a 500, a
 * stale action after a deploy) is rethrown by React to the nearest error
 * boundary, so a flipped switch replaced the whole page with the error screen.
 * Callers already roll back and toast on `!result.ok`; this lets them do the
 * same when the call itself fails. An action that ends in redirect() rejects
 * with Next's redirect error, which has to reach the router: it's rethrown.
 */
export async function safeAction<T>(call: () => Promise<T>): Promise<T | ActionFailure> {
  try {
    return await call()
  } catch (error) {
    unstable_rethrow(error)
    return { ok: false, error: threwMessage(error) }
  }
}

/** Whether a result is a failure, for actions that otherwise return nothing (or nothing with `ok`). */
export function actionFailed(result: unknown): result is ActionFailure {
  return typeof result === "object" && result !== null && (result as { ok?: unknown }).ok === false
}

/**
 * A guard that runs one call at a time and drops the calls made while it's
 * running. For a save whose pending state shows a frame late: Telegram's
 * MainButton only ignores taps once its progress shows, so a quick double tap
 * added the expense twice. Hold one per component (useState(createInFlight)).
 */
export function createInFlight() {
  let busy = false
  return async function once<T>(run: () => Promise<T>): Promise<T | undefined> {
    if (busy) return undefined
    busy = true
    try {
      return await run()
    } finally {
      busy = false
    }
  }
}

/** Toasts a failed result; for actions whose success needs nothing more (a redirect, a refresh). */
export function reportFailure(result: unknown) {
  if (actionFailed(result)) toast.error(result.error)
}
