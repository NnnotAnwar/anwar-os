// Inputs and shared types for the maintenance module. Client-safe.
import { z } from "zod"
import {
  maintenanceCategories,
  maintenanceUnits,
  type MaintenanceCategory,
  type MaintenanceLogKind,
  type MaintenanceUnit,
} from "@/db/schema/maintenance"
import { isIsoDay } from "./lib/dates"
import type { Schedule } from "./lib/schedule"
import type { ItemStatus } from "./lib/status"

export { maintenanceCategories, maintenanceUnits }
export type { MaintenanceCategory, MaintenanceLogKind, MaintenanceUnit, Schedule }

export const MAX_REMIND_DAYS = 365
/** Snooze choices (osbot's ⏰ buttons and the app's menu). */
export const snoozePeriods = ["week", "month"] as const
export type SnoozePeriod = (typeof snoozePeriods)[number]

const isoDay = z.string().refine(isIsoDay, "Use a date like 2026-12-24.")
const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use a currency code like CZK.")
const costMinor = z.number().int("Amounts are whole minor units.").min(0, "A cost can't be negative.").max(100_000_000_000, "That's too large.")

export const scheduleInput = z.discriminatedUnion(
  "kind",
  [
    z.object({
      kind: z.literal("interval"),
      every: z.number().int("Use a whole number.").min(1, "Every 1 or more.").max(999, "Up to 999."),
      unit: z.enum(maintenanceUnits),
    }),
    z
      .object({ kind: z.literal("yearly"), month: z.number().int().min(1).max(12), day: z.number().int().min(1).max(31) })
      .refine((s) => s.day <= new Date(Date.UTC(2000, s.month, 0)).getUTCDate(), "That day doesn't exist in that month."),
    z.object({ kind: z.literal("once") }),
  ],
  { error: "Pick how often it repeats." },
)

const fields = {
  title: z.string().trim().min(1, "Give it a name, e.g. Boiler service.").max(80, "Keep the name under 80 characters."),
  category: z.enum(maintenanceCategories, { error: "Pick a category." }),
  remindDays: z.number().int("Reminders are whole days.").min(0, "Remind 0 days before (the day itself) or more.").max(MAX_REMIND_DAYS, "Remind up to 365 days ahead."),
  /** The usual cost, in minor units, with its currency; null = no estimate. */
  cost: z.object({ minor: costMinor, currency }).nullable(),
  link: z
    .string()
    .trim()
    .max(2000, "Keep the link under 2000 characters.")
    .refine((v) => v === "" || /^https?:\/\/\S+$/.test(v), "Use a full link starting with https://."),
  notes: z.string().trim().max(2000, "Keep notes under 2000 characters."),
}

export const createItemInput = z
  .object({
    title: fields.title,
    category: fields.category.default("other"),
    schedule: scheduleInput,
    /** The next due date. Optional for a yearly date (the next one from today) or when lastDoneOn is given. */
    dueOn: isoDay.optional(),
    /** When it was last done: logged in the history, and an interval's first due date counts from it. */
    lastDoneOn: isoDay.optional(),
    /** Default: the category's (30 days for car and money, 7 for home…). */
    remindDays: fields.remindDays.optional(),
    cost: fields.cost.default(null),
    link: fields.link.default(""),
    notes: fields.notes.default(""),
    /** The starter template it comes from (lib/templates.ts). */
    template: z.string().trim().min(1).max(40).nullable().default(null),
  })
  .refine((v) => v.schedule.kind !== "once" || v.dueOn, { message: "Pick the date it's due.", path: ["dueOn"] })
  .refine((v) => v.schedule.kind !== "interval" || v.dueOn || v.lastDoneOn, {
    message: "Pick the next due date, or when it was last done.",
    path: ["dueOn"],
  })

/** Only the fields given change. A new schedule or due date restarts the reminders from today. */
export const updateItemInput = z.object({
  id: z.uuid(),
  title: fields.title.optional(),
  category: fields.category.optional(),
  schedule: scheduleInput.optional(),
  dueOn: isoDay.optional(),
  remindDays: fields.remindDays.optional(),
  cost: fields.cost.optional(),
  link: fields.link.optional(),
  notes: fields.notes.optional(),
})

export const itemIdInput = z.object({ id: z.uuid() })

export const doneInput = z.object({
  id: z.uuid(),
  /** Default: today (the owner's). */
  doneOn: isoDay.optional(),
  /** What it cost this time, in minor units; null = nothing logged. */
  cost: z.object({ minor: costMinor, currency }).nullable().default(null),
  note: z.string().trim().max(500, "Keep the note under 500 characters.").default(""),
  /** A receipt: one of the viewer's Files items. */
  fileId: z.uuid().nullable().default(null),
  /** Also record the cost as an expense in Budget (the budget module's createTransaction). */
  logExpense: z.boolean().default(false),
})

export const skipInput = z.object({
  id: z.uuid(),
  note: z.string().trim().max(500, "Keep the note under 500 characters.").default(""),
})

export const snoozeInput = z.object({
  id: z.uuid(),
  /** A week or a month from today (the owner's), or until a given day. */
  period: z.enum(snoozePeriods).optional(),
  until: isoDay.optional(),
})

export const unsnoozeInput = z.object({
  id: z.uuid(),
  /** Undo of a Snooze: put back the snooze it had before (snooze's previousSnooze); omitted or null = no snooze. */
  restore: isoDay.nullable().optional(),
})

export const logIdInput = z.object({ logId: z.uuid() })

export const updateLogInput = z.object({
  logId: z.uuid(),
  cost: z.object({ minor: costMinor, currency }).nullable().optional(),
  note: z.string().trim().max(500, "Keep the note under 500 characters.").optional(),
  fileId: z.uuid().nullable().optional(),
})

export const listItemsInput = z.object({
  query: z.string().trim().max(100).optional(),
  category: z.enum(maintenanceCategories).optional(),
  /** Finished one-offs too. */
  includeDone: z.boolean().default(false),
  limit: z.number().int().min(1).max(500).default(300),
})

export const upcomingInput = z.object({
  /** Items whose date that counts (due, or snoozed until) is within this many days from today. */
  days: z.number().int().min(0).max(366).default(30),
  includeOverdue: z.boolean().default(true),
})

export type MaintenanceCost = { minor: number; currency: string }

export type MaintenanceItem = {
  id: string
  title: string
  category: MaintenanceCategory
  schedule: Schedule
  /** "Every 2 years", "Every year on 1 Apr", "Once". */
  scheduleLabel: string
  dueOn: string
  remindDays: number
  cost: MaintenanceCost | null
  link: string
  notes: string
  snoozedUntil: string | null
  completedOn: string | null
  template: string | null
  /** The latest Done, if any. */
  lastDoneOn: string | null
  status: ItemStatus
  createdAt: string
  updatedAt: string
}

export type LogEntry = {
  id: string
  kind: MaintenanceLogKind
  doneOn: string
  dueOn: string | null
  cost: MaintenanceCost | null
  note: string
  file: { id: string; name: string; mime: string } | null
  budgetTransactionId: string | null
  /** Opens the transaction in Budget. */
  budgetHref: string | null
}

export type ItemDetail = MaintenanceItem & {
  today: string
  log: LogEntry[]
  /** The next Telegram card: "window" / "due" / "snooze" and its day, or null. */
  nextReminder: { stage: string; day: string } | null
}

export type ItemsList = { today: string; items: MaintenanceItem[] }

/** What Done / Skip / Snooze return: the item as it is now, and the history entry made (for Undo). */
export type ActionResult = {
  item: MaintenanceItem
  today: string
  logId: string | null
  /** The Budget expense "Log expense" made, or null. */
  expense: { id: string; href: string } | null
  /** Why the expense couldn't be logged (the Done itself was saved). */
  expenseError?: string
}

/** "Due soon" from the other modules, read-only and linked (documents, budget). */
export type OtherSource = {
  source: "documents" | "budget"
  id: string
  title: string
  day: string
  /** "Passport expires", "Payment · 1 299 Kč". */
  detail: string
  href: string
}
