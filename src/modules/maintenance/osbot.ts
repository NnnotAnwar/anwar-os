import "server-only"
import { asc, inArray, isNull } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { maintenanceItems as m } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { itemColumns, markDone, MaintenanceInputError, snoozeItem } from "./actions"
import { categoryEmoji, categoryLabels } from "./lib/categories"
import { daysBetween, formatDate, formatShortDate, ownerClock } from "./lib/dates"
import { describeSchedule, scheduleOf } from "./lib/schedule"
import { candidateKeys, dueReminders, REMINDER_KEY, REMINDER_TIME } from "./lib/reminders"
import { snoozePeriods, type MaintenanceCategory } from "./schema"

// What osbot needs from maintenance: the reminder cards due now (one per item,
// at 10:00 in the owner's clock when it enters its remind window and on the
// due day, late once if the bot was down), and ✓ Done / ⏰ Snooze from the
// card. Runs inside actAs(owner) (the osbot API wrapper), so RLS scopes
// everything to the owner. The schedule itself is pure: lib/reminders.ts.

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

const itemUrl = (id: string) => `${baseUrl()}/app/maintenance/${id}`

export type MaintenanceReminder = {
  id: string
  title: string
  category: MaintenanceCategory
  categoryLabel: string
  emoji: string
  dueOn: string
  /** "24 Dec 2026". */
  dateLabel: string
  /** Days from today to the due date; negative once overdue. */
  daysLeft: number
  /** "window" (entering the remind window), "due" (the due day) or "snooze" (a snoozed card). */
  stage: "window" | "due" | "snooze"
  /** True when the bot missed the day and sends it now. */
  late: boolean
  /** "24 Nov", for "This was due on 24 Nov". */
  sendLabel: string
  /** "Every 2 years", "Once". */
  scheduleLabel: string
  /** A one-off: Done finishes it. */
  once: boolean
  notes: string
  /** What maintenance/reminders/ack takes once sent. */
  key: string
  url: string
}

export type MaintenanceRemindersDue = { today: string; time: string; reminderTime: string; items: MaintenanceReminder[]; url: string }

/** The reminder cards due now that osbot hasn't sent yet. Nothing is marked sent until reminders/ack. */
export async function remindersDue(timezone: string, now = new Date()): Promise<MaintenanceRemindersDue> {
  const clock = ownerClock(timezone, now)
  const rows = await asViewer((tx) => tx.select(itemColumns).from(m).where(isNull(m.completedOn)).orderBy(asc(m.dueOn), asc(m.title)))
  const sent = await deliveredKeys("maintenance", rows.flatMap(candidateKeys))
  const items = dueReminders(rows, clock, sent).map(({ item, ...due }) => {
    const schedule = scheduleOf(item)
    return {
      id: item.id,
      title: item.title,
      category: item.category,
      categoryLabel: categoryLabels[item.category],
      emoji: categoryEmoji[item.category],
      dueOn: item.dueOn,
      dateLabel: formatDate(item.dueOn),
      daysLeft: daysBetween(clock.today, item.dueOn),
      stage: due.stage,
      late: due.late,
      sendLabel: formatShortDate(due.sendOn),
      scheduleLabel: describeSchedule(schedule),
      once: schedule.kind === "once",
      notes: item.notes.slice(0, 300),
      key: due.key,
      url: itemUrl(item.id),
    }
  })
  return { ...clock, reminderTime: REMINDER_TIME, items, url: `${baseUrl()}/app/maintenance` }
}

export const ackRemindersInput = z.object({
  keys: z.array(z.string().regex(REMINDER_KEY, "Expected <item id>:<due on>:<stage>.")).min(1).max(200),
})

/** Records cards as sent. Keys of items the owner can't see are skipped; repeats are no-ops. */
export async function ackReminders({ keys }: z.infer<typeof ackRemindersInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => REMINDER_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: m.id }).from(m).where(inArray(m.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  const acked = await recordDeliveries("maintenance", keys.filter((k) => mine.has(idOf(k))))
  return { acked }
}

export const doneFromBotInput = z.object({ id: z.uuid() })

export type BotDone = {
  id: string
  title: string
  /** The history entry, for ↩ Undo. */
  logId: string | null
  /** Null once a one-off is finished. */
  nextDueOn: string | null
  /** "Next: 21 Dec 2027" or "All done". */
  nextLabel: string
  url: string
}

/** ✓ Done from a card: done today, the next due date per the schedule. */
export async function doneFromBot({ id }: z.infer<typeof doneFromBotInput>): Promise<BotDone> {
  const r = await markDone({ id, cost: null, note: "", fileId: null, logExpense: false })
  const finished = Boolean(r.item.completedOn)
  return {
    id,
    title: r.item.title,
    logId: r.logId,
    nextDueOn: finished ? null : r.item.dueOn,
    nextLabel: finished ? "All done" : `Next: ${formatDate(r.item.dueOn)}`,
    url: itemUrl(id),
  }
}

export const snoozeFromBotInput = z.object({ id: z.uuid(), period: z.enum(snoozePeriods) })

export type BotSnooze = { id: string; title: string; until: string; label: string; time: string }

/** ⏰ 1 week / 1 month from a card. */
export async function snoozeFromBot(input: z.infer<typeof snoozeFromBotInput>): Promise<BotSnooze> {
  const r = await snoozeItem(input)
  return { id: input.id, title: r.item.title, until: r.until, label: r.label, time: r.time }
}

export { MaintenanceInputError }
