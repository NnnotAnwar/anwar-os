/**
 * Small pure helpers for the Today Mini App (/tg/today): task grouping, the
 * "Tomorrow" date, overdue labels, which events are still ahead, streak and
 * goal-step wording. Unit-tested in today.test.ts.
 */

/** "2026-12-19" + n days, by the calendar (no time zone involved). */
export function addIsoDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number)
  const date = new Date(Date.UTC(y!, m! - 1, d! + days))
  return date.toISOString().slice(0, 10)
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

type DatedTask = { dueDate: string | null }

/** Open tasks due before `today` and on it, each in the order given. */
export function splitByDue<T extends DatedTask>(tasks: T[], today: string): { overdue: T[]; today: T[] } {
  const overdue: T[] = []
  const due: T[] = []
  for (const task of tasks) {
    if (task.dueDate !== null && task.dueDate < today) overdue.push(task)
    else due.push(task)
  }
  return { overdue, today: due }
}

/** "Yesterday", "3 days late". Null for a task that isn't late. */
export function lateLabel(dueDate: string | null, today: string): string | null {
  if (!dueDate || dueDate >= today) return null
  const days = daysBetween(dueDate, today)
  return days === 1 ? "Yesterday" : `${days} days late`
}

/** Events that haven't ended by `now`; all-day ones count until the day is over (the caller's window). */
export function stillAhead<T extends { end: string; allDay: boolean }>(events: T[], now: Date): T[] {
  return events.filter((e) => e.allDay || new Date(e.end).getTime() > now.getTime())
}

/** "5-day streak", "1 day", "" for none. */
export function streakLabel(current: number): string {
  if (current <= 0) return ""
  return current === 1 ? "1 day" : `${current}-day streak`
}

type StepGoal = { status: string; progress: { kind: string } }

/** A +1 makes sense for an active goal that counts a number (books, runs…). */
export function canStep(goal: StepGoal): boolean {
  return goal.status === "active" && goal.progress.kind === "target"
}

/** Replaces one item (by id) in a list, keeping its place. */
export function replaceById<T extends { id: string }>(items: T[], next: T): T[] {
  return items.map((item) => (item.id === next.id ? next : item))
}
