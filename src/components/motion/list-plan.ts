// What a changed list should animate, worked out from where its rows were and
// where they are now. Pure, so it can be tested without a browser.

export type Spot = { top: number; left: number; width?: number }

/** More than this at once is a new view (a filter, a search), not an edit: it just appears. */
export const MAX_CHANGES = 6

export type ListPlan<T> = {
  /** Rows that stay, and how far back each starts from. */
  moves: { row: T; dx: number; dy: number }[]
  enters: T[]
  /** Rows to fade out where they were. */
  leaves: T[]
}

const NOTHING = { moves: [], enters: [], leaves: [] }

export function planList<T>(before: ReadonlyMap<T, Spot>, after: ReadonlyMap<T, Spot>): ListPlan<T> {
  const enters = [...after.keys()].filter((row) => !before.has(row))
  const leaves = [...before.keys()].filter((row) => !after.has(row))
  if (enters.length + leaves.length > MAX_CHANGES) return NOTHING
  // Every row replaced at once (server data with new keys): nothing to follow.
  if (before.size > 1 && leaves.length === before.size && enters.length > 0) return NOTHING

  const moves: ListPlan<T>["moves"] = []
  for (const [row, now] of after) {
    const was = before.get(row)
    if (!was) continue
    const dx = was.left - now.left
    const dy = was.top - now.top
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moves.push({ row, dx, dy })
  }
  return { moves, enters, leaves }
}
