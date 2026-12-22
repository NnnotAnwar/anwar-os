import "server-only"
import { and, asc, desc, eq, gt, inArray, isNull, max, or, sql, type SQL } from "drizzle-orm"
import { z } from "zod"
import { asViewer, requireViewer } from "@/core/auth"
import { defineAction } from "@/core/module"
import { hasModule, runModuleAction } from "@/core/module-actions"
import type { Tx } from "@/db"
import { filesFiles, maintenanceItems as m, maintenanceLog as l } from "@/db/schema"
import { foldAccents } from "@/lib/search-text"
import { foldedLike, likeContains } from "@/lib/sql-like"
import type { Account, UpcomingPayment } from "@/modules/budget/schema"
import type { DocumentsList } from "@/modules/documents/schema"
import { formatMoney } from "@/modules/budget/lib/money"
import { defaultRemindDays, categoryLabels } from "./lib/categories"
import { addDaysIso, addMonthsIso, formatShortDate, ownerClock } from "./lib/dates"
import { nextReminder, REMINDER_TIME } from "./lib/reminders"
import {
  addInterval,
  describeSchedule,
  nextAfterDone,
  nextAfterSkip,
  nextYearlyAfter,
  nextYearlyFrom,
  scheduleColumns,
  scheduleOf,
  yearlyIn,
  type Schedule,
} from "./lib/schedule"
import { itemStatus } from "./lib/status"
import { templates } from "./lib/templates"
import {
  createItemInput,
  doneInput,
  itemIdInput,
  listItemsInput,
  logIdInput,
  maintenanceCategories,
  skipInput,
  snoozeInput,
  updateItemInput,
  unsnoozeInput,
  updateLogInput,
  upcomingInput,
  type ActionResult,
  type ItemDetail,
  type ItemsList,
  type LogEntry,
  type MaintenanceCost,
  type MaintenanceItem,
  type OtherSource,
} from "./schema"

/** A message the UI and the bot can show as is (missing item, bad dates…). */
export class MaintenanceInputError extends Error {}

const columns = {
  id: m.id,
  title: m.title,
  category: m.category,
  schedule: m.schedule,
  every: m.every,
  unit: m.unit,
  yearlyMonth: m.yearlyMonth,
  yearlyDay: m.yearlyDay,
  dueOn: m.dueOn,
  remindDays: m.remindDays,
  costMinor: m.costMinor,
  currency: m.currency,
  link: m.link,
  notes: m.notes,
  snoozedUntil: m.snoozedUntil,
  remindersFrom: m.remindersFrom,
  completedOn: m.completedOn,
  template: m.template,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt,
}

export type ItemRow = {
  id: string
  title: string
  category: MaintenanceItem["category"]
  schedule: Schedule["kind"]
  every: number | null
  unit: Extract<Schedule, { kind: "interval" }>["unit"] | null
  yearlyMonth: number | null
  yearlyDay: number | null
  dueOn: string
  remindDays: number
  costMinor: number | null
  currency: string | null
  link: string
  notes: string
  snoozedUntil: string | null
  remindersFrom: string
  completedOn: string | null
  template: string | null
  createdAt: Date
  updatedAt: Date
}

const costOf = (minor: number | null, currency: string | null): MaintenanceCost | null =>
  minor !== null && currency ? { minor, currency } : null

export function toItem(row: ItemRow, today: string, lastDoneOn: string | null): MaintenanceItem {
  const schedule = scheduleOf(row)
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    schedule,
    scheduleLabel: describeSchedule(schedule),
    dueOn: row.dueOn,
    remindDays: row.remindDays,
    cost: costOf(row.costMinor, row.currency),
    link: row.link,
    notes: row.notes,
    snoozedUntil: row.snoozedUntil,
    completedOn: row.completedOn,
    template: row.template,
    lastDoneOn,
    status: itemStatus(row, today),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

/** Soonest first by the date that counts (due, or snoozed until), finished ones last. */
export function byDate(a: MaintenanceItem, b: MaintenanceItem) {
  if (Boolean(a.completedOn) !== Boolean(b.completedOn)) return a.completedOn ? 1 : -1
  if (a.completedOn && b.completedOn) return b.completedOn.localeCompare(a.completedOn)
  return a.status.effectiveOn.localeCompare(b.status.effectiveOn) || a.title.localeCompare(b.title)
}

/** The viewer's calendar day and clock: "today" depends on their zone, not the server's. */
export async function viewerClock() {
  // The session first: reading the clock before any request data breaks prerendering.
  const viewer = await requireViewer()
  return ownerClock(viewer.timezone, new Date())
}

async function viewerToday() {
  return (await viewerClock()).today
}

/** The latest Done of each item. */
async function lastDone(tx: Tx, ids: string[]) {
  const map = new Map<string, string>()
  if (!ids.length) return map
  const rows = await tx
    .select({ itemId: l.itemId, day: max(l.doneOn) })
    .from(l)
    .where(and(inArray(l.itemId, ids), eq(l.kind, "done")))
    .groupBy(l.itemId)
  for (const row of rows) if (row.day) map.set(row.itemId, row.day)
  return map
}

async function findRow(tx: Tx, id: string): Promise<ItemRow | null> {
  const [row] = await tx.select(columns).from(m).where(eq(m.id, id))
  return row ?? null
}

async function requireRow(tx: Tx, id: string) {
  const row = await findRow(tx, id)
  if (!row) throw new MaintenanceInputError("That item doesn't exist anymore.")
  return row
}

/** The row, locked until the transaction ends: Done, Skip, Snooze and Undo of one item take turns. */
async function lockRow(tx: Tx, id: string): Promise<ItemRow> {
  const [row] = await tx.select(columns).from(m).where(eq(m.id, id)).for("update")
  if (!row) throw new MaintenanceInputError("That item doesn't exist anymore.")
  return row
}

/**
 * The same Done or Skip (same day) logged moments ago: a double tap or a
 * resent request, which gets that entry back instead of a second one.
 */
async function justLogged(tx: Tx, itemId: string, kind: LogEntry["kind"], doneOn: string) {
  const [twin] = await tx
    .select({ id: l.id })
    .from(l)
    .where(and(eq(l.itemId, itemId), eq(l.kind, kind), eq(l.doneOn, doneOn), gt(l.createdAt, sql`now() - interval '10 seconds'`)))
    .orderBy(desc(l.createdAt))
    .limit(1)
  return twin?.id ?? null
}

/** What Undo of a Done or Skip puts back besides the due date. */
const stateBefore = (row: ItemRow) => ({ snoozedUntilBefore: row.snoozedUntil, remindersFromBefore: row.remindersFrom })

async function itemOf(tx: Tx, id: string, today: string) {
  const row = await requireRow(tx, id)
  return toItem(row, today, (await lastDone(tx, [id])).get(id) ?? null)
}

export const budgetHref = (id: string, day: string) => `/app/budget/transactions?month=${day.slice(0, 7)}&edit=${id}`

async function logEntries(tx: Tx, itemId: string): Promise<LogEntry[]> {
  const rows = await tx
    .select({
      id: l.id,
      kind: l.kind,
      doneOn: l.doneOn,
      dueOn: l.dueOn,
      costMinor: l.costMinor,
      currency: l.currency,
      note: l.note,
      fileId: l.fileId,
      fileName: filesFiles.name,
      fileMime: filesFiles.mime,
      budgetTransactionId: l.budgetTransactionId,
    })
    .from(l)
    .leftJoin(filesFiles, eq(filesFiles.id, l.fileId))
    .where(eq(l.itemId, itemId))
    .orderBy(desc(l.doneOn), desc(l.createdAt))
    .limit(100)
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    doneOn: r.doneOn,
    dueOn: r.dueOn,
    cost: costOf(r.costMinor, r.currency),
    note: r.note,
    file: r.fileId && r.fileName ? { id: r.fileId, name: r.fileName, mime: r.fileMime ?? "application/octet-stream" } : null,
    budgetTransactionId: r.budgetTransactionId,
    budgetHref: r.budgetTransactionId ? budgetHref(r.budgetTransactionId, r.doneOn) : null,
  }))
}

async function detail(tx: Tx, id: string, clock: { today: string; time: string }): Promise<ItemDetail | null> {
  const row = await findRow(tx, id)
  if (!row) return null
  const log = await logEntries(tx, id)
  const last = log.find((e) => e.kind === "done")?.doneOn ?? null
  const next = nextReminder(row, clock)
  return { ...toItem(row, clock.today, last), today: clock.today, log, nextReminder: next }
}

async function checkFile(tx: Tx, fileId: string | null | undefined) {
  if (!fileId) return
  const [file] = await tx.select({ id: filesFiles.id }).from(filesFiles).where(eq(filesFiles.id, fileId))
  if (!file) throw new MaintenanceInputError("That receipt is no longer in Files. Pick it again.")
}

function isCheckViolation(error: unknown) {
  const e = error as { code?: string; cause?: { code?: string } }
  return e.code === "23514" || e.cause?.code === "23514"
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (error) {
    if (isCheckViolation(error)) throw new MaintenanceInputError("Check the dates, the schedule and the cost: something is out of range.")
    throw error
  }
}

/** Categories whose label contains the text ("car" finds the Car category). */
function categoriesMatching(query: string) {
  const q = foldAccents(query).toLowerCase()
  return maintenanceCategories.filter((c) => foldAccents(categoryLabels[c]).toLowerCase().includes(q))
}

/** The first due date of a new item when none was given. */
function firstDue(schedule: Schedule, today: string, lastDoneOn: string | undefined) {
  if (schedule.kind === "interval") return addInterval(lastDoneOn!, schedule.every, schedule.unit)
  if (schedule.kind === "yearly") {
    return lastDoneOn ? nextYearlyAfter(lastDoneOn, schedule.month, schedule.day) : nextYearlyFrom(today, schedule.month, schedule.day)
  }
  throw new MaintenanceInputError("Pick the date it's due.")
}

/**
 * Records the cost as an expense in Budget through the budget module's own
 * createTransaction: on the first open account in that currency, dated the
 * day it was done, noted with the item's title and tagged "maintenance".
 */
export async function recordExpense(title: string, cost: MaintenanceCost, day: string): Promise<{ id: string; href: string }> {
  if (!(await hasModule("budget"))) throw new MaintenanceInputError("Budget isn't available.")
  if (cost.minor <= 0) throw new MaintenanceInputError("Enter what it cost first.")
  const accounts = await runModuleAction<Account[]>("budget", "listAccounts", {})
  const account = accounts.find((a) => a.currency === cost.currency && !a.archived)
  if (!account) throw new MaintenanceInputError(`There's no ${cost.currency} account in Budget to log it on. Add one first.`)
  const { id } = await runModuleAction<{ id: string }>("budget", "createTransaction", {
    accountId: account.id,
    amountMinor: -cost.minor,
    occurredOn: day,
    note: title,
    tags: ["maintenance"],
  })
  return { id, href: budgetHref(id, day) }
}

async function result(id: string, today: string, logId: string | null, expense: ActionResult["expense"] = null, expenseError?: string): Promise<ActionResult> {
  const item = await asViewer((tx) => itemOf(tx, id, today))
  return { item, today, logId, expense, ...(expenseError ? { expenseError } : {}) }
}

/** Marks a cycle done on `doneOn` and moves the due date on. Shared by the app and osbot. */
export async function markDone(input: z.infer<typeof doneInput>): Promise<ActionResult> {
  const today = await viewerToday()
  const doneOn = input.doneOn ?? today
  if (doneOn > today) throw new MaintenanceInputError("It can't be done in the future: pick today or an earlier day.")
  if (input.logExpense && !input.cost) throw new MaintenanceInputError("Enter what it cost to log it in Budget.")
  const { logId, title, repeated } = await asViewer(async (tx) => {
    const row = await lockRow(tx, input.id)
    const twin = await justLogged(tx, row.id, "done", doneOn)
    if (twin) return { logId: twin, title: row.title, repeated: true }
    if (row.completedOn) throw new MaintenanceInputError("That one-off is already done.")
    await checkFile(tx, input.fileId)
    const next = nextAfterDone(scheduleOf(row), row.dueOn, doneOn)
    return guarded(async () => {
      const [entry] = await tx
        .insert(l)
        .values({
          itemId: row.id,
          kind: "done",
          doneOn,
          dueOn: row.dueOn,
          costMinor: input.cost?.minor ?? null,
          currency: input.cost?.currency ?? null,
          note: input.note,
          fileId: input.fileId,
          ...stateBefore(row),
        })
        .returning({ id: l.id })
      await tx
        .update(m)
        .set({ dueOn: next ?? row.dueOn, completedOn: next ? null : doneOn, snoozedUntil: null, remindersFrom: today })
        .where(eq(m.id, row.id))
      return { logId: entry!.id, title: row.title, repeated: false }
    })
  })
  let expense: ActionResult["expense"] = null
  let expenseError: string | undefined
  if (input.logExpense && input.cost && !repeated) {
    try {
      expense = await recordExpense(title, input.cost, doneOn)
      await asViewer((tx) => tx.update(l).set({ budgetTransactionId: expense!.id }).where(eq(l.id, logId)))
    } catch (error) {
      if (!(error instanceof MaintenanceInputError)) console.error("maintenance: log expense failed", error)
      expenseError = error instanceof MaintenanceInputError ? error.message : "The expense wasn't logged in Budget. Try again from the history."
    }
  }
  return result(input.id, today, logId, expense, expenseError)
}

/** A week or a month from today, or until a given day. Shared by the app and osbot. */
export async function snoozeItem(
  input: z.infer<typeof snoozeInput>,
): Promise<ActionResult & { until: string; label: string; time: string; previousSnooze: string | null }> {
  const today = await viewerToday()
  const until = input.until ?? (input.period === "month" ? addMonthsIso(today, 1) : addDaysIso(today, 7))
  if (until <= today) throw new MaintenanceInputError("Snooze until a day after today.")
  if (until > addDaysIso(today, 366)) throw new MaintenanceInputError("Snooze up to a year ahead.")
  const previousSnooze = await asViewer(async (tx) => {
    const row = await lockRow(tx, input.id)
    if (row.completedOn) throw new MaintenanceInputError("That one-off is already done.")
    await tx.update(m).set({ snoozedUntil: until }).where(eq(m.id, row.id))
    return row.snoozedUntil
  })
  return { ...(await result(input.id, today, null)), until, label: formatShortDate(until), time: REMINDER_TIME, previousSnooze }
}

export const actions = {
  list: defineAction({
    description:
      "The user's maintenance items (recurring chores: car insurance, STK, boiler service, tax return…) soonest first, each with its schedule, due date, status (overdue, due today, in N days, snoozed), reminder days, cost estimate and the last time it was done. Optionally filtered by text in the title (or category) and by category (car, home, health, money, admin, other); finished one-offs only with includeDone.",
    kind: "read",
    input: listItemsInput,
    handler: async ({ query, category, includeDone, limit }): Promise<ItemsList> => {
      const today = await viewerToday()
      return asViewer(async (tx) => {
        const where: SQL[] = []
        if (query) {
          const cats = categoriesMatching(query)
          where.push(or(foldedLike(m.title, likeContains(query)), cats.length ? inArray(m.category, cats) : undefined)!)
        }
        if (category) where.push(eq(m.category, category))
        if (!includeDone) where.push(isNull(m.completedOn))
        const rows = await tx
          .select(columns)
          .from(m)
          .where(where.length ? and(...where) : undefined)
          .orderBy(asc(m.dueOn), asc(m.title))
          .limit(limit)
        const last = await lastDone(tx, rows.map((r) => r.id))
        return { today, items: rows.map((r) => toItem(r, today, last.get(r.id) ?? null)).sort(byDate) }
      })
    },
  }),
  get: defineAction({
    description: "One maintenance item with its schedule, status, next Telegram reminder and history (done / skipped, cost, note, receipt, Budget link). Null if it doesn't exist.",
    kind: "read",
    input: itemIdInput,
    handler: async ({ id }): Promise<ItemDetail | null> => {
      const clock = await viewerClock()
      return asViewer((tx) => detail(tx, id, clock))
    },
  }),
  upcoming: defineAction({
    description:
      "Maintenance items due within the next `days` days (default 30; a snoozed one counts from its snooze date), soonest first; overdue ones are included unless includeOverdue is false.",
    kind: "read",
    input: upcomingInput,
    handler: async ({ days, includeOverdue }): Promise<ItemsList> => {
      const today = await viewerToday()
      const until = addDaysIso(today, days)
      return asViewer(async (tx) => {
        const rows = await tx.select(columns).from(m).where(isNull(m.completedOn)).orderBy(asc(m.dueOn))
        const last = await lastDone(tx, rows.map((r) => r.id))
        const items = rows
          .map((r) => toItem(r, today, last.get(r.id) ?? null))
          .filter((i) => i.status.effectiveOn <= until && (includeOverdue || i.status.tone !== "overdue"))
          .sort(byDate)
        return { today, items }
      })
    },
  }),
  create: defineAction({
    description:
      "Add a maintenance item: a title, a category (car, home, health, money, admin, other), a schedule ({kind: 'interval', every, unit: day|week|month|year} counted from the last time it was done; {kind: 'yearly', month, day} a fixed date each year; {kind: 'once'}), the next due date (YYYY-MM-DD) and/or when it was last done (logged in the history; an interval's first due date counts from it), how many days before to be reminded in Telegram (default per category), an optional cost estimate {minor, currency}, a link and notes.",
    kind: "write",
    input: createItemInput,
    handler: async ({ schedule, dueOn, lastDoneOn, remindDays, cost, ...fields }): Promise<ItemDetail> => {
      const clock = await viewerClock()
      const { today } = clock
      if (lastDoneOn && lastDoneOn > today) throw new MaintenanceInputError("The last time can't be in the future.")
      const due = dueOn ?? firstDue(schedule, today, lastDoneOn)
      return asViewer((tx) =>
        guarded(async () => {
          const [row] = await tx
            .insert(m)
            .values({
              ...fields,
              ...scheduleColumns(schedule),
              dueOn: due,
              remindDays: remindDays ?? defaultRemindDays[fields.category],
              costMinor: cost?.minor ?? null,
              currency: cost?.currency ?? null,
              remindersFrom: today,
            })
            .returning({ id: m.id })
          if (lastDoneOn) await tx.insert(l).values({ itemId: row!.id, kind: "done", doneOn: lastDoneOn, dueOn: null })
          return (await detail(tx, row!.id, clock))!
        }),
      )
    },
  }),
  update: defineAction({
    description:
      "Change a maintenance item: only the fields given change. A new schedule, due date or reminder days restart its Telegram reminders from today; a new due date clears a snooze (and reopens a finished one-off). To record that it was done use done instead.",
    kind: "write",
    input: updateItemInput,
    handler: async ({ id, schedule, dueOn, cost, ...fields }): Promise<ItemDetail> => {
      const clock = await viewerClock()
      const { today } = clock
      return asViewer(async (tx) => {
        const current = await requireRow(tx, id)
        const set: Partial<typeof m.$inferInsert> = {}
        for (const [key, value] of Object.entries(fields)) if (value !== undefined) Object.assign(set, { [key]: value })
        if (cost !== undefined) {
          set.costMinor = cost?.minor ?? null
          set.currency = cost?.currency ?? null
        }
        let due = dueOn
        if (schedule) {
          Object.assign(set, scheduleColumns(schedule))
          if (schedule.kind !== "once") set.completedOn = null
          if (!due && schedule.kind === "yearly" && current.dueOn !== yearlyIn(Number(current.dueOn.slice(0, 4)), schedule.month, schedule.day)) {
            due = nextYearlyFrom(today, schedule.month, schedule.day)
          }
        }
        const dueChanged = due !== undefined && due !== current.dueOn
        if (dueChanged) {
          set.dueOn = due
          set.snoozedUntil = null
          set.completedOn = null
        }
        const scheduleChanged = schedule !== undefined && JSON.stringify(schedule) !== JSON.stringify(scheduleOf(current))
        if (dueChanged || scheduleChanged || (fields.remindDays !== undefined && fields.remindDays !== current.remindDays)) set.remindersFrom = today
        await guarded(async () => {
          if (Object.keys(set).length) await tx.update(m).set(set).where(eq(m.id, id))
        })
        return (await detail(tx, id, clock))!
      })
    },
  }),
  done: defineAction({
    description:
      "Record that a maintenance item was done (default today; doneOn for an earlier day), optionally with what it cost {minor, currency}, a note and a receipt (a Files item id). The next due date moves on per its schedule (a one-off is finished). With logExpense the cost is also recorded as an expense in Budget. Returns the item as it is now and the history entry's id (undo takes it).",
    kind: "write",
    input: doneInput,
    handler: (input) => markDone(input),
  }),
  skip: defineAction({
    description:
      "Skip a recurring maintenance item this time: logged as skipped, and the due date moves to the next one after today, as if it had been done on time. One-offs can't be skipped.",
    kind: "write",
    input: skipInput,
    handler: async ({ id, note }): Promise<ActionResult> => {
      const today = await viewerToday()
      const logId = await asViewer(async (tx) => {
        const row = await lockRow(tx, id)
        const twin = await justLogged(tx, row.id, "skipped", today)
        if (twin) return twin
        if (row.completedOn) throw new MaintenanceInputError("That one-off is already done.")
        const next = nextAfterSkip(scheduleOf(row), row.dueOn, today)
        if (!next) throw new MaintenanceInputError("A one-off can't be skipped: snooze it, change its date or delete it.")
        const [entry] = await tx
          .insert(l)
          .values({ itemId: id, kind: "skipped", doneOn: today, dueOn: row.dueOn, note, ...stateBefore(row) })
          .returning({ id: l.id })
        await tx.update(m).set({ dueOn: next, snoozedUntil: null, remindersFrom: today }).where(eq(m.id, id))
        return entry!.id
      })
      return result(id, today, logId)
    },
  }),
  snooze: defineAction({
    description:
      "Snooze a maintenance item: no reminders and not overdue until the given day (`until`, YYYY-MM-DD) or a week / a month from today (`period`); osbot reminds again at 10:00 that day.",
    kind: "write",
    input: snoozeInput,
    handler: (input) => snoozeItem(input),
  }),
  unsnooze: defineAction({
    description:
      "Clear a maintenance item's snooze: it counts from its due date again. To undo a snooze, pass restore = the previousSnooze snooze returned (the snooze it had before, or null).",
    kind: "write",
    input: unsnoozeInput,
    handler: async ({ id, restore }): Promise<ActionResult> => {
      const today = await viewerToday()
      await asViewer(async (tx) => {
        await lockRow(tx, id)
        await tx.update(m).set({ snoozedUntil: restore ?? null }).where(eq(m.id, id))
      })
      return result(id, today, null)
    },
  }),
  undo: defineAction({
    description:
      "Undo the latest Done or Skip of a maintenance item (by its history entry's id): the entry is removed, the item is due on the date it had before, with the snooze and reminders it had, and an expense it logged in Budget is deleted.",
    kind: "write",
    input: logIdInput,
    handler: async ({ logId }): Promise<ActionResult> => {
      const today = await viewerToday()
      const { itemId, budgetTransactionId } = await asViewer(async (tx) => {
        const [found] = await tx.select({ itemId: l.itemId }).from(l).where(eq(l.id, logId))
        if (!found) throw new MaintenanceInputError("That entry is already gone.")
        await lockRow(tx, found.itemId)
        // Read again under the lock: a Done or Undo running at the same time has finished by now.
        const [entry] = await tx
          .select({
            itemId: l.itemId,
            dueOn: l.dueOn,
            budgetTransactionId: l.budgetTransactionId,
            snoozedUntilBefore: l.snoozedUntilBefore,
            remindersFromBefore: l.remindersFromBefore,
          })
          .from(l)
          .where(eq(l.id, logId))
        if (!entry) throw new MaintenanceInputError("That entry is already gone.")
        const [latest] = await tx.select({ id: l.id }).from(l).where(eq(l.itemId, entry.itemId)).orderBy(desc(l.createdAt)).limit(1)
        if (latest?.id !== logId || !entry.dueOn) throw new MaintenanceInputError("Only the latest Done or Skip can be undone.")
        await tx.delete(l).where(eq(l.id, logId))
        await tx
          .update(m)
          .set({
            dueOn: entry.dueOn,
            completedOn: null,
            snoozedUntil: entry.snoozedUntilBefore,
            // Entries from before these were kept leave the reminders as they are.
            ...(entry.remindersFromBefore ? { remindersFrom: entry.remindersFromBefore } : {}),
          })
          .where(eq(m.id, entry.itemId))
        return entry
      })
      if (budgetTransactionId && (await hasModule("budget"))) {
        await runModuleAction("budget", "deleteTransactions", { ids: [budgetTransactionId] }).catch((error) =>
          console.error("maintenance: undo couldn't delete the expense", error),
        )
      }
      return result(itemId, today, null)
    },
  }),
  updateLog: defineAction({
    description: "Change a history entry of a maintenance item: its cost {minor, currency} (null = none), note or receipt (a Files item id; null = none).",
    kind: "write",
    input: updateLogInput,
    handler: async ({ logId, cost, note, fileId }): Promise<LogEntry> =>
      asViewer(async (tx) => {
        const [entry] = await tx.select({ itemId: l.itemId }).from(l).where(eq(l.id, logId))
        if (!entry) throw new MaintenanceInputError("That entry is already gone.")
        await checkFile(tx, fileId)
        const set: Partial<typeof l.$inferInsert> = {}
        if (cost !== undefined) {
          set.costMinor = cost?.minor ?? null
          set.currency = cost?.currency ?? null
        }
        if (note !== undefined) set.note = note
        if (fileId !== undefined) set.fileId = fileId
        await guarded(async () => {
          if (Object.keys(set).length) await tx.update(l).set(set).where(eq(l.id, logId))
        })
        return (await logEntries(tx, entry.itemId)).find((e) => e.id === logId)!
      }),
  }),
  deleteLog: defineAction({
    description: "Permanently delete one history entry of a maintenance item. The due date doesn't change (use undo for the latest Done).",
    kind: "write",
    input: logIdInput,
    handler: async ({ logId }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(l).where(eq(l.id, logId)).returning({ id: l.id })
        return { deleted: deleted.length }
      }),
  }),
  logExpense: defineAction({
    description:
      "Record a history entry's cost as an expense in Budget (on the first open account in its currency, dated the day it was done, noted with the item's title, tagged maintenance). Once per entry.",
    kind: "write",
    input: logIdInput,
    handler: async ({ logId }): Promise<{ id: string; href: string }> => {
      const entry = await asViewer(async (tx) => {
        const [row] = await tx
          .select({ doneOn: l.doneOn, costMinor: l.costMinor, currency: l.currency, budgetTransactionId: l.budgetTransactionId, title: m.title })
          .from(l)
          .innerJoin(m, eq(m.id, l.itemId))
          .where(eq(l.id, logId))
        return row ?? null
      })
      if (!entry) throw new MaintenanceInputError("That entry is already gone.")
      if (entry.budgetTransactionId) return { id: entry.budgetTransactionId, href: budgetHref(entry.budgetTransactionId, entry.doneOn) }
      const cost = costOf(entry.costMinor, entry.currency)
      if (!cost) throw new MaintenanceInputError("Enter what it cost first.")
      const expense = await recordExpense(entry.title, cost, entry.doneOn)
      await asViewer((tx) => tx.update(l).set({ budgetTransactionId: expense.id }).where(eq(l.id, logId)))
      return expense
    },
  }),
  delete: defineAction({
    description: "Permanently delete a maintenance item and its history. Receipts stay in Files; expenses stay in Budget.",
    kind: "write",
    input: itemIdInput,
    handler: async ({ id }) =>
      asViewer(async (tx) => {
        const deleted = await tx.delete(m).where(eq(m.id, id)).returning({ id: m.id })
        return { deleted: deleted.length }
      }),
  }),
  templates: defineAction({
    description:
      "Starter templates (common Czech car and home chores: car insurance, STK, e-vignette, boiler service, smoke detector, tax return, dentist…) with their schedule, reminder days and a note on the current rule; `added` marks the ones already added. Nothing is created: add one with create (template = its id).",
    kind: "read",
    input: z.object({}),
    handler: async () => {
      const added = await asViewer((tx) => tx.selectDistinct({ template: m.template }).from(m))
      const ids = new Set(added.map((a) => a.template))
      return templates.map((t) => ({ ...t, added: ids.has(t.id) }))
    },
  }),
  otherSources: defineAction({
    description:
      "Other things coming due, read-only from their own modules: document expiries (Documents) and recurring payments (Budget) within the next `days` days (default 30). Each links to its own module.",
    kind: "read",
    input: z.object({ days: z.number().int().min(1).max(62).default(30) }),
    handler: async ({ days }): Promise<OtherSource[]> => {
      const [docsOn, budgetOn] = await Promise.all([hasModule("documents"), hasModule("budget")])
      const [docs, payments] = await Promise.all([
        docsOn
          ? runModuleAction<DocumentsList>("documents", "upcoming", { days, includeExpired: true }).catch(() => null)
          : null,
        budgetOn ? runModuleAction<UpcomingPayment[]>("budget", "upcomingPayments", { days }).catch(() => null) : null,
      ])
      const out: OtherSource[] = []
      for (const doc of docs?.documents ?? []) {
        out.push({
          source: "documents",
          id: doc.id,
          title: doc.name,
          day: doc.expiresOn,
          detail: doc.status.tone === "expired" ? "Expired" : "Expires",
          href: `/app/documents/${doc.id}`,
        })
      }
      for (const p of payments ?? []) {
        out.push({
          source: "budget",
          id: `${p.recurringId}:${p.date}`,
          title: p.note || p.categoryName || "Payment",
          day: p.date,
          detail: `${p.subscription ? "Subscription" : "Payment"} · ${formatMoney(p.amountMinor, p.currency)}`,
          href: p.subscription ? "/app/budget/subscriptions" : "/app/budget/recurring",
        })
      }
      return out.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title))
    },
  }),
}

export { columns as itemColumns }
