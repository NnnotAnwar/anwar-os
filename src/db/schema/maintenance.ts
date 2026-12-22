import { sql } from "drizzle-orm"
import { bigint, char, check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { filesFiles } from "./files"

// Module: maintenance (the recurring grown-up chores: car insurance, STK,
// boiler service, the tax return…). Private only: nothing here is ever
// public. RLS, triggers and grants live in the module's RLS migration;
// Drizzle only describes the shape. Money is bigint minor units + ISO 4217.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

export const maintenanceCategories = ["car", "home", "health", "money", "admin", "other"] as const
export type MaintenanceCategory = (typeof maintenanceCategories)[number]

/**
 * How the next due date moves once an item is done: `interval` = every N
 * days / weeks / months / years from the day it was done; `yearly` = a fixed
 * day each year (a tax deadline, an insurance anniversary); `once` = a one-off
 * due date (done = finished).
 */
export const maintenanceSchedules = ["interval", "yearly", "once"] as const
export type MaintenanceSchedule = (typeof maintenanceSchedules)[number]

export const maintenanceUnits = ["day", "week", "month", "year"] as const
export type MaintenanceUnit = (typeof maintenanceUnits)[number]

/** A history entry: done (the next due date moved on) or skipped this time. */
export const maintenanceLogKinds = ["done", "skipped"] as const
export type MaintenanceLogKind = (typeof maintenanceLogKinds)[number]

/**
 * One chore. `due_on` is the current cycle's due date; `snoozed_until` parks it
 * (no reminders, not overdue) until that day. osbot reminds at 10:00 in the
 * owner's clock `remind_days` before `due_on` and on the day; stages before
 * `reminders_from` (the day the current cycle or schedule was set) are never
 * sent. A finished one-off has `completed_on`.
 */
export const maintenanceItems = pgTable(
  "maintenance_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    title: text("title").notNull(),
    category: text("category", { enum: maintenanceCategories }).notNull().default("other"),
    schedule: text("schedule", { enum: maintenanceSchedules }).notNull(),
    every: integer("every"),
    unit: text("unit", { enum: maintenanceUnits }),
    yearlyMonth: integer("yearly_month"),
    yearlyDay: integer("yearly_day"),
    dueOn: date("due_on", { mode: "string" }).notNull(),
    remindDays: integer("remind_days").notNull().default(7),
    costMinor: bigint("cost_minor", { mode: "number" }),
    currency: char("currency", { length: 3 }),
    link: text("link").notNull().default(""),
    notes: text("notes").notNull().default(""),
    snoozedUntil: date("snoozed_until", { mode: "string" }),
    remindersFrom: date("reminders_from", { mode: "string" }).notNull().default(sql`current_date`),
    completedOn: date("completed_on", { mode: "string" }),
    /** The starter template it was added from, if any (the templates list marks it as added). */
    template: text("template"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of maintenance_log's (owner_id, item_id) foreign key.
    unique("maintenance_items_owner_id_key").on(t.ownerId, t.id),
    index("maintenance_items_owner_due_idx").on(t.ownerId, t.dueOn),
    check("maintenance_items_title_length", sql`char_length(${t.title}) between 1 and 80`),
    check("maintenance_items_category_valid", sql`${t.category} in (${list(maintenanceCategories)})`),
    check(
      "maintenance_items_schedule_valid",
      // coalesce: a null column (every, unit, …) would make the comparison null, which a check lets through.
      sql`coalesce((${t.schedule} = 'interval' and ${t.every} between 1 and 999 and ${t.unit} in (${list(maintenanceUnits)}) and ${t.yearlyMonth} is null and ${t.yearlyDay} is null)
        or (${t.schedule} = 'yearly' and ${t.every} is null and ${t.unit} is null and ${t.yearlyMonth} between 1 and 12 and ${t.yearlyDay} between 1 and 31)
        or (${t.schedule} = 'once' and ${t.every} is null and ${t.unit} is null and ${t.yearlyMonth} is null and ${t.yearlyDay} is null), false)`,
    ),
    check("maintenance_items_completed_once", sql`${t.completedOn} is null or ${t.schedule} = 'once'`),
    check("maintenance_items_remind_days_range", sql`${t.remindDays} between 0 and 365`),
    check(
      "maintenance_items_cost_valid",
      sql`coalesce((${t.costMinor} is null and ${t.currency} is null) or (${t.costMinor} between 0 and 100000000000 and ${t.currency} ~ '^[A-Z]{3}$'), false)`,
    ),
    check("maintenance_items_link_valid", sql`${t.link} = '' or (char_length(${t.link}) <= 2000 and ${t.link} ~ '^https?://[^[:space:]]+$')`),
    check("maintenance_items_notes_length", sql`char_length(${t.notes}) <= 2000`),
    check("maintenance_items_template_length", sql`${t.template} is null or char_length(${t.template}) between 1 and 40`),
  ],
)

/**
 * The history: each Done or Skip, with the due date of the cycle it closed
 * and the item's snooze and reminder start before it (Undo puts them back), what it cost, a note, a receipt from Files (deleting
 * the file just unlinks it) and the Budget transaction "Log expense" made.
 */
export const maintenanceLog = pgTable(
  "maintenance_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    itemId: uuid("item_id").notNull(),
    kind: text("kind", { enum: maintenanceLogKinds }).notNull().default("done"),
    doneOn: date("done_on", { mode: "string" }).notNull(),
    /** The due date of the cycle this entry closed; null for a "last done" logged when the item was added. */
    dueOn: date("due_on", { mode: "string" }),
    costMinor: bigint("cost_minor", { mode: "number" }),
    currency: char("currency", { length: 3 }),
    note: text("note").notNull().default(""),
    fileId: uuid("file_id").references(() => filesFiles.id, { onDelete: "set null" }),
    budgetTransactionId: uuid("budget_transaction_id"),
    /** The item's snooze and reminder start before this Done or Skip: Undo puts them back. Null on older entries. */
    snoozedUntilBefore: date("snoozed_until_before", { mode: "string" }),
    remindersFromBefore: date("reminders_from_before", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // With owner_id in the key, an entry can only belong to the owner's own item.
    foreignKey({
      name: "maintenance_log_item_fk",
      columns: [t.ownerId, t.itemId],
      foreignColumns: [maintenanceItems.ownerId, maintenanceItems.id],
    }).onDelete("cascade"),
    index("maintenance_log_item_done_idx").on(t.itemId, t.doneOn),
    index("maintenance_log_owner_idx").on(t.ownerId),
    index("maintenance_log_file_idx").on(t.fileId),
    check("maintenance_log_kind_valid", sql`${t.kind} in (${list(maintenanceLogKinds)})`),
    check(
      "maintenance_log_cost_valid",
      sql`coalesce((${t.costMinor} is null and ${t.currency} is null) or (${t.costMinor} between 0 and 100000000000 and ${t.currency} ~ '^[A-Z]{3}$'), false)`,
    ),
    check("maintenance_log_note_length", sql`char_length(${t.note}) <= 500`),
  ],
)
