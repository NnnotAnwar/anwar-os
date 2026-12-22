/** Rows with the server's values and save time where the server has a newer copy; the rest unchanged. */
export function followEntries<E extends { id: string; updatedAt: string }, I extends { id: string | null; initial: unknown; updatedAt: string | null }>(
  items: I[],
  entries: E[],
  values: (entry: E) => I["initial"],
): I[] {
  const byId = new Map(entries.map((e) => [e.id, e]))
  let changed = false
  const next = items.map((item) => {
    const entry = item.id ? byId.get(item.id) : undefined
    if (!entry || (item.updatedAt && Date.parse(entry.updatedAt) <= Date.parse(item.updatedAt))) return item
    changed = true
    return { ...item, initial: values(entry), updatedAt: entry.updatedAt }
  })
  return changed ? next : items
}
