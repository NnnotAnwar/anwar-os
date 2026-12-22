import { sql } from "drizzle-orm"
import { bigint, char, check, date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { filesFiles } from "./files"
import { peoplePeople } from "./people"

// Module: loans ("Lent & borrowed": the drill Petr has, the 500 CZK owed to
// Anna). Strictly private: no public policy of any kind, never in the
// sitemap, IndexNow or osbot's inline mode. RLS, triggers and grants live in
// the module's RLS migration; Drizzle only describes the shape. Money is
// bigint minor units + ISO 4217.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

/** "lent" = the owner gave it to someone; "borrowed" = the owner has someone else's. */
export const loanDirections = ["lent", "borrowed"] as const
export type LoanDirection = (typeof loanDirections)[number]

/** "out" until it comes back ("returned") or is given up on ("written_off"). */
export const loanStatuses = ["out", "returned", "written_off"] as const
export type LoanStatus = (typeof loanStatuses)[number]

/**
 * One thing lent or borrowed: an object ("drill", "book 'Piranesi'") and/or
 * money (amount + currency). Who: `person_id` links a People person (deleting
 * them just unlinks it), `name` is always kept (the free-text name, or the
 * person's name when it was saved). `expected_on` is the agreed return day;
 * `remind_on` is when osbot sends its card (the expected day, or N days after
 * `started_on`; ⏰ moves it on). Cards for a `remind_on` before
 * `reminders_from` (the day it was set) are never sent, so logging an old loan
 * doesn't fire a stale card. `closed_on` is the day it was returned or written
 * off. The photo is a Files item (Files → Lent & borrowed); the Budget
 * transactions are the ones "Log in Budget" made for the handover and the return.
 */
export const loansLoans = pgTable(
  "loans_loans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    direction: text("direction", { enum: loanDirections }).notNull(),
    what: text("what").notNull().default(""),
    amountMinor: bigint("amount_minor", { mode: "number" }),
    currency: char("currency", { length: 3 }),
    personId: uuid("person_id").references(() => peoplePeople.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    startedOn: date("started_on", { mode: "string" }).notNull().default(sql`current_date`),
    expectedOn: date("expected_on", { mode: "string" }),
    remindOn: date("remind_on", { mode: "string" }).notNull(),
    remindersFrom: date("reminders_from", { mode: "string" }).notNull().default(sql`current_date`),
    note: text("note").notNull().default(""),
    photoFileId: uuid("photo_file_id").references(() => filesFiles.id, { onDelete: "set null" }),
    status: text("status", { enum: loanStatuses }).notNull().default("out"),
    closedOn: date("closed_on", { mode: "string" }),
    budgetTransactionId: uuid("budget_transaction_id"),
    returnTransactionId: uuid("return_transaction_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("loans_loans_owner_status_remind_idx").on(t.ownerId, t.status, t.remindOn),
    index("loans_loans_person_idx").on(t.personId),
    index("loans_loans_photo_idx").on(t.photoFileId),
    check("loans_loans_direction_valid", sql`${t.direction} in (${list(loanDirections)})`),
    check("loans_loans_status_valid", sql`${t.status} in (${list(loanStatuses)})`),
    check("loans_loans_what_length", sql`char_length(${t.what}) <= 200`),
    check("loans_loans_something", sql`${t.what} <> '' or ${t.amountMinor} is not null`),
    check(
      "loans_loans_money_valid",
      // coalesce: a null column would make the comparison null, which a check lets through.
      sql`coalesce((${t.amountMinor} is null and ${t.currency} is null) or (${t.amountMinor} between 1 and 100000000000 and ${t.currency} ~ '^[A-Z]{3}$'), false)`,
    ),
    check("loans_loans_name_length", sql`char_length(${t.name}) between 1 and 120`),
    check("loans_loans_note_length", sql`char_length(${t.note}) <= 2000`),
    check("loans_loans_expected_after_start", sql`${t.expectedOn} is null or ${t.expectedOn} >= ${t.startedOn}`),
    check("loans_loans_closed_valid", sql`(${t.status} = 'out') = (${t.closedOn} is null)`),
  ],
)
