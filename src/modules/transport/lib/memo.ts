// A small in-process cache for Golemio's answers. Not "use cache" (as the
// weather's forecast is): departures go stale in seconds, so a board is
// fresh for `freshMs` and then fetched again by the next request, while a
// failed fetch keeps serving the last good answer for up to `staleMs`.
// Concurrent requests for the same key share one fetch. Pure (the clock is
// passed in), unit-tested in memo.test.ts.

export type Memo<T> = {
  /** The cached value when fresh, else `load()`'s; the last good value when `load` fails within `staleMs`. */
  get(key: string, load: () => Promise<T>): Promise<T>
  clear(): void
}

export function memo<T>({ freshMs, staleMs, maxEntries = 200, now = Date.now }: { freshMs: number; staleMs: number; maxEntries?: number; now?: () => number }): Memo<T> {
  const entries = new Map<string, { value: T; at: number }>()
  const pending = new Map<string, Promise<T>>()

  function remember(key: string, value: T) {
    entries.delete(key)
    entries.set(key, { value, at: now() })
    // Oldest first (Map keeps insertion order): drop the oldest beyond the cap.
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value!)
  }

  return {
    async get(key, load) {
      const hit = entries.get(key)
      if (hit && now() - hit.at < freshMs) return hit.value
      let running = pending.get(key)
      if (!running) {
        running = load()
          .then((value) => {
            remember(key, value)
            return value
          })
          .finally(() => pending.delete(key))
        pending.set(key, running)
      }
      try {
        return await running
      } catch (error) {
        if (hit && now() - hit.at < staleMs) return hit.value
        throw error
      }
    },
    clear() {
      entries.clear()
      pending.clear()
    },
  }
}
