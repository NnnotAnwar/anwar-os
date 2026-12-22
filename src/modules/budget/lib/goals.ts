import { monthOf, monthRange, monthsBetween } from "./dates"

/**
 * What still has to go in each month to reach the target by the deadline, or
 * null without a deadline. Counts the whole months left: the ones after this
 * month that end by the deadline (at least one), so "by 1 January" in November
 * is December alone, and the figure errs on the safe side.
 */
export function monthlyNeeded(
  goal: { targetMinor: number; progressMinor: number; deadline: string | null },
  today: string,
): number | null {
  if (!goal.deadline) return null
  const left = goal.targetMinor - goal.progressMinor
  if (left <= 0) return 0
  const deadlineMonth = monthOf(goal.deadline)
  const wholeLast = monthRange(deadlineMonth).to === goal.deadline
  const months = Math.max(1, monthsBetween(monthOf(today), deadlineMonth) - (wholeLast ? 0 : 1))
  // Rounded up to whole units: "CZK 6,429 a month" is the useful figure.
  return Math.ceil(left / months / 100) * 100
}
