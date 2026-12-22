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
 * Runs a server action so that a throw comes back as a failed result. An
 * action awaited inside startTransition that throws (no network, a 500, a
 * stale action after a deploy) is rethrown by React to the nearest error
 * boundary, so a flipped switch replaced the whole page with the error screen.
 * Callers already roll back and toast on `!result.ok`; this lets them do the
 * same when the call itself fails.
 */
export async function safeAction<T>(call: () => Promise<T>): Promise<T | ActionFailure> {
  try {
    return await call()
  } catch {
    return { ok: false, error: ACTION_THREW }
  }
}
