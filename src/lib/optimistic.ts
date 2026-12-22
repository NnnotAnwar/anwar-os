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
