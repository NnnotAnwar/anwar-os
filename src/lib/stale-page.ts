// Whether this page was loaded from a build the server no longer runs. Set by
// the first server action the server didn't recognize (src/lib/optimistic.ts)
// and never cleared: only a reload brings the new build's actions.

let stale = false
const listeners = new Set<() => void>()

export function markStale() {
  if (stale) return
  stale = true
  for (const listener of listeners) listener()
}

export function isStale() {
  return stale
}

export function subscribeStale(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
