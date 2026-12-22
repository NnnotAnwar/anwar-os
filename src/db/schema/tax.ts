import { sql } from "drizzle-orm"
import { check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { filesFiles } from "./files"

// Module: tax (the yearly Czech income tax checklist: the papers to collect,
// the questions that decide between the employer's annual settlement and an
// own return, the deadlines). Private only: nothing here is ever public. RLS,
// triggers and grants live in the module's RLS migration; Drizzle only
// describes the shape. No personal identification number (rodné číslo, ID
// card or passport number, bank account) is ever stored here: there is no
// column for one, and the free-text fields refuse anything shaped like a
// birth number (src/modules/tax/lib/personal-id.ts).

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

/** "Did you have more than one employer?": one, several one after another, several at the same time. */
export const taxEmployerAnswers = ["one", "sequential", "parallel", "unsure"] as const
export type TaxEmployerAnswer = (typeof taxEmployerAnswers)[number]

/** With two at the same time: was the second only a small DPP / DPČ taxed by the withholding tax (srážková daň)? */
export const taxSideJobAnswers = ["withholding", "advances", "unsure"] as const
export type TaxSideJobAnswer = (typeof taxSideJobAnswers)[number]

/** "Did you sign the prohlášení (with every employer, for the months you worked there)?" */
export const taxYesNoAnswers = ["yes", "no", "unsure"] as const
export type TaxYesNoAnswer = (typeof taxYesNoAnswers)[number]

/** Other income under §§ 7–10 (rent, freelance, investments, sales): none, 20,000 CZK or less, more. */
export const taxOtherIncomeAnswers = ["none", "small", "over", "unsure"] as const
export type TaxOtherIncomeAnswer = (typeof taxOtherIncomeAnswers)[number]

/** How the year will be settled: by the employer, or an own return on paper, electronically or through an advisor. */
export const taxFilingMethods = ["undecided", "employer", "paper", "electronic", "advisor"] as const
export type TaxFilingMethod = (typeof taxFilingMethods)[number]

/** A checklist paper: still to get, asked for, in hand, or not needed this year. */
export const taxItemStatuses = ["missing", "requested", "ready", "not_needed"] as const
export type TaxItemStatus = (typeof taxItemStatuses)[number]

/**
 * One tax year (the calendar year the income was earned in; the return is
 * filed the year after). The answers decide the path; null = not answered.
 * `excluded_transactions` are Budget transactions the owner left out of the
 * candidate deductions: ids only, read back through Budget's own actions, so
 * no foreign key into Budget's tables.
 */
export const taxYears = pgTable(
  "tax_years",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    year: integer("year").notNull(),
    employers: text("employers", { enum: taxEmployerAnswers }),
    sideJob: text("side_job", { enum: taxSideJobAnswers }),
    declaration: text("declaration", { enum: taxYesNoAnswers }),
    otherIncome: text("other_income", { enum: taxOtherIncomeAnswers }),
    foreignIncome: text("foreign_income", { enum: taxYesNoAnswers }),
    filing: text("filing", { enum: taxFilingMethods }).notNull().default("undecided"),
    excludedTransactions: uuid("excluded_transactions").array().notNull().default(sql`'{}'::uuid[]`),
    notes: text("notes").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of tax_items' (owner_id, year_id) foreign key.
    unique("tax_years_owner_id_key").on(t.ownerId, t.id),
    unique("tax_years_owner_year_key").on(t.ownerId, t.year),
    check("tax_years_year_range", sql`${t.year} between 2000 and 2100`),
    check("tax_years_employers_valid", sql`${t.employers} is null or ${t.employers} in (${list(taxEmployerAnswers)})`),
    check("tax_years_side_job_valid", sql`${t.sideJob} is null or ${t.sideJob} in (${list(taxSideJobAnswers)})`),
    check("tax_years_declaration_valid", sql`${t.declaration} is null or ${t.declaration} in (${list(taxYesNoAnswers)})`),
    check("tax_years_other_income_valid", sql`${t.otherIncome} is null or ${t.otherIncome} in (${list(taxOtherIncomeAnswers)})`),
    check("tax_years_foreign_income_valid", sql`${t.foreignIncome} is null or ${t.foreignIncome} in (${list(taxYesNoAnswers)})`),
    check("tax_years_filing_valid", sql`${t.filing} in (${list(taxFilingMethods)})`),
    check("tax_years_excluded_size", sql`coalesce(array_length(${t.excludedTransactions}, 1), 0) <= 2000`),
    check("tax_years_notes_length", sql`char_length(${t.notes}) <= 2000`),
  ],
)

/**
 * A paper on the year's checklist: `kind` is its id in the library
 * (src/modules/tax/lib/checklist.ts) or "custom" for one the owner added.
 */
export const taxItems = pgTable(
  "tax_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    yearId: uuid("year_id").notNull(),
    kind: text("kind").notNull().default("custom"),
    title: text("title").notNull(),
    status: text("status", { enum: taxItemStatuses }).notNull().default("missing"),
    note: text("note").notNull().default(""),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of tax_item_files' (owner_id, item_id) foreign key.
    unique("tax_items_owner_id_key").on(t.ownerId, t.id),
    // With owner_id in the key, an item can only sit on the owner's own year.
    foreignKey({
      name: "tax_items_year_fk",
      columns: [t.ownerId, t.yearId],
      foreignColumns: [taxYears.ownerId, taxYears.id],
    }).onDelete("cascade"),
    index("tax_items_year_idx").on(t.yearId, t.position),
    index("tax_items_owner_idx").on(t.ownerId),
    check("tax_items_kind_shape", sql`${t.kind} ~ '^[a-z0-9-]{1,40}$'`),
    check("tax_items_title_length", sql`char_length(${t.title}) between 1 and 120`),
    check("tax_items_status_valid", sql`${t.status} in (${list(taxItemStatuses)})`),
    check("tax_items_note_length", sql`char_length(${t.note}) <= 1000`),
  ],
)

/** Files items attached to a checklist paper (the scan or the PDF). Detaching leaves the file in Files. */
export const taxItemFiles = pgTable(
  "tax_item_files",
  {
    ownerId: ownerId(),
    itemId: uuid("item_id").notNull(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => filesFiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "tax_item_files_pkey", columns: [t.itemId, t.fileId] }),
    foreignKey({
      name: "tax_item_files_item_fk",
      columns: [t.ownerId, t.itemId],
      foreignColumns: [taxItems.ownerId, taxItems.id],
    }).onDelete("cascade"),
    index("tax_item_files_file_idx").on(t.fileId),
    index("tax_item_files_owner_idx").on(t.ownerId),
  ],
)
