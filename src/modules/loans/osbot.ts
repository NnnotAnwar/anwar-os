import "server-only"
import { inArray } from "drizzle-orm"
import { z } from "zod"
import { asViewer } from "@/core/auth"
import { loansLoans as l } from "@/db/schema"
import { deliveredKeys, recordDeliveries } from "@/modules/osbot/deliveries"
import { actions, LoanInputError, openRows, snoozeLoan, toItem } from "./actions"
import { daysBetween, formatDate, formatShortDate, ownerClock } from "./lib/dates"
import { dueReminders, REMINDER_KEY, REMINDER_TIME, reminderKey, SNOOZE_DAYS } from "./lib/reminders"
import { balanceSentence, balances } from "./lib/totals"
import type { LoanDirection } from "./schema"

// What osbot needs from Lent & borrowed: the reminder cards due now (10:00 in
// the owner's clock on the return or reminder day, late once if the bot was
// down), ✓ Returned and ⏰ 1 week from a card, and the weekly review's line.
// Runs inside actAs(owner) (the osbot API wrapper), so RLS scopes everything
// to the owner. The schedule itself is pure: lib/reminders.ts. Nothing here
// ever reaches inline mode (src/modules/osbot/lib/inline.ts has no loans source).

function baseUrl() {
  return (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "")
}

const loanUrl = (id: string) => `${baseUrl()}/app/loans/${id}`

export type LoanReminder = {
  id: string
  direction: LoanDirection
  /** "Drill", "CZK 500 · rent". */
  title: string
  name: string
  /** "3 Dec 2026": the day it changed hands. */
  sinceLabel: string
  /** Days it has been out. */
  daysOut: number
  /** The agreed return day ("24 Dec 2026"), if any. */
  expectedLabel: string | null
  /** Days past the agreed day (0 on the day), when there is one. */
  overdueDays: number | null
  late: boolean
  /** "24 Dec": the day the card was meant for. */
  sendLabel: string
  /** "Petr owes you CZK 1,500" for money, else null. */
  balance: string | null
  note: string
  /** What loans/reminders/ack takes once sent. */
  key: string
  url: string
}

export type LoanRemindersDue = { today: string; time: string; reminderTime: string; items: LoanReminder[]; url: string }

/** The reminder cards due now that osbot hasn't sent yet. Nothing is marked sent until reminders/ack. */
export async function remindersDue(timezone: string, now = new Date()): Promise<LoanRemindersDue> {
  const clock = ownerClock(timezone, now)
  const rows = await asViewer(openRows)
  const sent = await deliveredKeys("loan", rows.map((r) => reminderKey(r.id, r.remindOn)))
  const items = dueReminders(rows, clock, sent).map(({ loan: row, ...due }): LoanReminder => {
    const loan = toItem(row, clock.today)
    const [balance] = loan.amount ? balances([loan]) : []
    return {
      id: loan.id,
      direction: loan.direction,
      title: loan.title,
      name: loan.name,
      sinceLabel: formatDate(loan.startedOn),
      daysOut: daysBetween(loan.startedOn, clock.today),
      expectedLabel: loan.expectedOn ? formatDate(loan.expectedOn) : null,
      overdueDays: loan.expectedOn ? Math.max(0, daysBetween(loan.expectedOn, clock.today)) : null,
      late: due.late,
      sendLabel: formatShortDate(row.remindOn),
      balance: balance ? balanceSentence(balance) : null,
      note: loan.note.slice(0, 300),
      key: due.key,
      url: loanUrl(loan.id),
    }
  })
  return { ...clock, reminderTime: REMINDER_TIME, items, url: `${baseUrl()}/app/loans` }
}

export const ackRemindersInput = z.object({
  keys: z.array(z.string().regex(REMINDER_KEY, "Expected <loan id>:<remind on>.")).min(1).max(200),
})

/** Records cards as sent. Keys of loans the owner can't see are skipped; repeats are no-ops. */
export async function ackReminders({ keys }: z.infer<typeof ackRemindersInput>): Promise<{ acked: number }> {
  const idOf = (key: string) => REMINDER_KEY.exec(key)![1]!
  const ids = [...new Set(keys.map(idOf))]
  const visible = await asViewer((tx) => tx.select({ id: l.id }).from(l).where(inArray(l.id, ids)))
  const mine = new Set(visible.map((v) => v.id))
  return { acked: await recordDeliveries("loan", keys.filter((k) => mine.has(idOf(k)))) }
}

export const idFromBotInput = z.object({ id: z.uuid() })

/** ✓ Returned from a card: back today. */
export async function returnedFromBot({ id }: z.infer<typeof idFromBotInput>) {
  const loan = await actions.returned.handler({ id })
  return { id, title: loan.title, name: loan.name, closedOn: loan.closedOn, label: loan.state.detail, url: loanUrl(id) }
}

/** ↩ Undo of ✓ Returned: still out. */
export async function reopenFromBot({ id }: z.infer<typeof idFromBotInput>) {
  const loan = await actions.reopen.handler({ id })
  return { id, title: loan.title, name: loan.name, url: loanUrl(id) }
}

/** ⏰ 1 week from a card: one more card at 10:00 that day. */
export async function snoozeFromBot({ id }: z.infer<typeof idFromBotInput>) {
  const loan = await snoozeLoan({ id, days: SNOOZE_DAYS })
  return { id, title: loan.title, until: loan.remindOn, label: formatShortDate(loan.remindOn), time: REMINDER_TIME }
}

export type LoansLine = {
  lent: { count: number; overdue: number }
  borrowed: { count: number; overdue: number }
  url: string
}

/** The weekly review's line ("🤝 3 things lent out (1 overdue)"); null when nothing is out. */
export async function loansLine(timezone: string, now = new Date()): Promise<LoansLine | null> {
  const { today } = ownerClock(timezone, now)
  const loans = (await asViewer(openRows)).map((row) => toItem(row, today))
  if (!loans.length) return null
  const of = (direction: LoanDirection) => {
    const list = loans.filter((loan) => loan.direction === direction)
    return { count: list.length, overdue: list.filter((loan) => loan.state.tone === "overdue").length }
  }
  return { lent: of("lent"), borrowed: of("borrowed"), url: `${baseUrl()}/app/loans` }
}

export { LoanInputError }
