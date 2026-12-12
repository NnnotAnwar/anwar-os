import type { GoalStatus } from "../schema"

type Ordered = { id: string; status: GoalStatus }

function statusRank(s: GoalStatus) {
  return s === "active" ? 0 : s === "done" ? 1 : 2
}

/**
 * Moves a goal one place up or down among the goals with its status. Returns
 * the new list (grouped active, done, dropped) and that group's ids in their
 * new order (what reorderGoals saves), or null when it can't move that way.
 */
export function moveGoal<T extends Ordered>(goals: T[], id: string, by: -1 | 1): { goals: T[]; ids: string[] } | null {
  const goal = goals.find((g) => g.id === id)
  if (!goal) return null
  const same = goals.filter((g) => g.status === goal.status)
  const i = same.findIndex((g) => g.id === id)
  const j = i + by
  if (j < 0 || j >= same.length) return null
  const order = [...same]
  ;[order[i], order[j]] = [order[j]!, order[i]!]
  const rest = goals.filter((g) => g.status !== goal.status)
  return {
    goals: [...order, ...rest].sort((a, b) => statusRank(a.status) - statusRank(b.status)),
    ids: order.map((g) => g.id),
  }
}

/**
 * Puts the goals named in `ids` back in that order, in the slots they hold
 * now; every other goal stays where it is. Undoes a move whose save failed
 * without touching changes made since (a status, progress).
 */
export function restoreOrder<T extends { id: string }>(goals: T[], ids: string[]): T[] {
  const named = new Set(ids)
  const byId = new Map(goals.map((g) => [g.id, g]))
  const queue = ids.map((id) => byId.get(id)).filter((g): g is T => g !== undefined)
  let next = 0
  return goals.map((g) => (named.has(g.id) ? (queue[next++] ?? g) : g))
}

/** One goal's status set (or put back), the rest untouched. */
export function withStatus<T extends Ordered>(goals: T[], id: string, status: GoalStatus): T[] {
  return goals.map((g) => (g.id === id ? { ...g, status } : g))
}
