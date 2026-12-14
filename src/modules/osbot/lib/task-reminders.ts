// Which tasks with a time are due a Telegram reminder now. Pure: the server
// part (../task-reminders.ts) loads the open tasks and what was already sent.
//
// A task's due date and time are floating wall-clock values; they are read in
// the owner's time zone. A reminder is due once that moment has come and for
// LOOKBACK_MINUTES after it (the bot was down), and only if the task was not
// last changed after the moment had passed: a time set in the past has
// nothing to remind of. The key includes the date and time, so moving a task
// to another time arms its reminder again.

import { addDays, formatIsoDate, parseIsoDate, parseTime, wallClock, zonedToUtc } from "@/modules/calendar/lib/zoned"

export const LOOKBACK_MINUTES = 6 * 60
/** Sent later than this after its time: the card says "was due" instead of "now". */
export const LATE_AFTER_MINUTES = 10

const MINUTE = 60_000

export type ReminderTask = {
  id: string
  title: string
  dueDate: string
  /** "20:00" or "20:00:00", as Postgres returns a time. */
  dueTime: string
  updatedAt: Date
}

export type TaskReminder = {
  /** Acknowledged after sending: `<task id>:<due date>T<HH:MM>`. */
  key: string
  id: string
  title: string
  dueDate: string
  time: string
  /** The moment it was due, ISO. */
  at: string
  late: boolean
  /** "20:00" on the owner's today, "Sun 13 Dec · 20:00" otherwise. */
  when: string
}

export const TASK_REMINDER_KEY = /^[0-9a-f-]{36}:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

export const taskReminderKey = (id: string, dueDate: string, time: string) => `${id}:${dueDate}T${time}`

const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`))

/** The owner's days a due reminder can fall on (yesterday, for one due late last night). */
export function reminderDays(now: Date, timeZone: string) {
  const local = wallClock(now, timeZone)
  return { from: formatIsoDate(addDays(local, -1)), to: formatIsoDate(local) }
}

export function dueTaskReminders(tasks: ReminderTask[], now: Date, timeZone: string, delivered: ReadonlySet<string>): TaskReminder[] {
  const today = formatIsoDate(wallClock(now, timeZone))
  const due: TaskReminder[] = []
  for (const task of tasks) {
    const day = parseIsoDate(task.dueDate)
    const clock = parseTime(task.dueTime.slice(0, 5))
    if (!day || !clock) continue
    const time = task.dueTime.slice(0, 5)
    const at = zonedToUtc({ ...day, ...clock }, timeZone)
    const since = now.getTime() - at.getTime()
    if (since < 0 || since > LOOKBACK_MINUTES * MINUTE) continue
    if (task.updatedAt.getTime() > at.getTime()) continue
    const key = taskReminderKey(task.id, task.dueDate, time)
    if (delivered.has(key)) continue
    due.push({
      key,
      id: task.id,
      title: task.title,
      dueDate: task.dueDate,
      time,
      at: at.toISOString(),
      late: since > LATE_AFTER_MINUTES * MINUTE,
      when: task.dueDate === today ? time : `${dayLabel(task.dueDate)} · ${time}`,
    })
  }
  return due.sort((a, b) => a.at.localeCompare(b.at))
}
