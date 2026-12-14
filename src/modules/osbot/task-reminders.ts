import "server-only"
import { and, asc, gte, isNotNull, isNull, lte } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { hasModule } from "@/core/module-actions"
import { tasksTasks as t } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "./deliveries"
import { dueTaskReminders, reminderDays, TASK_REMINDER_KEY, taskReminderKey, type TaskReminder } from "./lib/task-reminders"

// Telegram reminders for tasks with a time: osbot asks every minute
// (GET tasks/reminders/due), sends each card, then acks its key
// (POST tasks/reminders/ack, osbot_deliveries "task"), so a reminder goes out
// once even across restarts. When it is due: lib/task-reminders.ts.

/** At most this many cards per minute (a long outage with many timed tasks). */
const MAX_PER_POLL = 20

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/+$/, "")
}

export type TaskReminderCard = TaskReminder & { url: string }

export async function taskRemindersDue(timezone: string, now = new Date()): Promise<{ items: TaskReminderCard[] }> {
  if (!(await hasModule("tasks"))) return { items: [] }
  const { from, to } = reminderDays(now, timezone)
  const rows = await asViewer((tx) =>
    tx
      .select({ id: t.id, title: t.title, dueDate: t.dueDate, dueTime: t.dueTime, updatedAt: t.updatedAt })
      .from(t)
      .where(and(isNull(t.doneAt), isNotNull(t.dueTime), gte(t.dueDate, from), lte(t.dueDate, to)))
      .orderBy(asc(t.dueDate), asc(t.dueTime))
      .limit(200),
  )
  const tasks = rows.flatMap((r) => (r.dueDate && r.dueTime ? [{ ...r, dueDate: r.dueDate, dueTime: r.dueTime }] : []))
  const delivered = await deliveredKeys(
    "task",
    tasks.map((task) => taskReminderKey(task.id, task.dueDate, task.dueTime.slice(0, 5))),
  )
  const base = baseUrl()
  const items = dueTaskReminders(tasks, now, timezone, delivered)
    .slice(0, MAX_PER_POLL)
    .map((r) => ({ ...r, url: `${base}/app/tasks?task=${r.id}` }))
  return { items }
}

export const ackTaskRemindersInput = z.object({
  keys: z.array(z.string().regex(TASK_REMINDER_KEY, "Not a task reminder key.")).min(1).max(100),
})

/** Sent: recorded, so it isn't returned again. Idempotent. */
export async function ackTaskReminders({ keys }: z.infer<typeof ackTaskRemindersInput>) {
  return { acked: await recordDeliveries("task", keys) }
}
