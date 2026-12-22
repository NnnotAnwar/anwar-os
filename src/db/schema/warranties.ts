import { sql } from "drizzle-orm"
import { bigint, char, check, date, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { budgetTransactions } from "./budget"
import { filesFiles } from "./files"

// Module: warranties (purchases with a warranty: the receipt, when it ends, a
// claim log). Private only: nothing here is ever public (no public policy, no
// sitemap, no osbot inline mode). RLS, triggers and grants live in the
// module's RLS migration; Drizzle only describes the shape. Money is bigint
// minor units + ISO 4217.
//
// It borrows from other modules instead of copying them: the receipt, the
// invoice, the warranty card and the manual are Files items (warranties_files),
// and the purchase can point at the Budget transaction it was paid with.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

/** What a linked file is to the purchase. */
export const warrantyFileKinds = ["receipt", "invoice", "warranty", "manual", "other"] as const
export type WarrantyFileKind = (typeof warrantyFileKinds)[number]

/**
 * How a claim ended: "open" while it is with the shop; "repaired" / "rejected"
 * leave the warranty running; "replaced" / "refunded" close the purchase.
 */
export const warrantyClaimOutcomes = ["open", "repaired", "replaced", "refunded", "rejected"] as const
export type WarrantyClaimOutcome = (typeof warrantyClaimOutcomes)[number]

/**
 * One purchase under warranty. `ends_on` is the last day covered: the purchase
 * day plus `warranty_months` (24 by default, the Czech statutory period for
 * consumer goods), or a custom day when `warranty_months` is null. osbot
 * reminds at 10:00 in the owner's clock 30 and 7 days before `ends_on`;
 * stages before `reminders_from` (the day the item or its end date was set)
 * are never sent.
 */
export const warrantiesItems = pgTable(
  "warranties_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    name: text("name").notNull(),
    shop: text("shop").notNull().default(""),
    purchasedOn: date("purchased_on", { mode: "string" }).notNull(),
    priceMinor: bigint("price_minor", { mode: "number" }),
    currency: char("currency", { length: 3 }),
    /** Null = a custom end date. */
    warrantyMonths: integer("warranty_months"),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    serialNumber: text("serial_number").notNull().default(""),
    notes: text("notes").notNull().default(""),
    /** The Budget expense it was paid with; deleting that transaction just unlinks it. */
    budgetTransactionId: uuid("budget_transaction_id").references(() => budgetTransactions.id, { onDelete: "set null" }),
    remindersFrom: date("reminders_from", { mode: "string" }).notNull().default(sql`current_date`),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of the files' and claims' (owner_id, item_id) foreign keys.
    unique("warranties_items_owner_id_key").on(t.ownerId, t.id),
    index("warranties_items_owner_ends_idx").on(t.ownerId, t.endsOn),
    index("warranties_items_transaction_idx").on(t.budgetTransactionId),
    check("warranties_items_name_length", sql`char_length(${t.name}) between 1 and 120`),
    check("warranties_items_shop_length", sql`char_length(${t.shop}) <= 120`),
    check(
      "warranties_items_price_valid",
      // coalesce: a null column would make the comparison null, which a check lets through.
      sql`coalesce((${t.priceMinor} is null and ${t.currency} is null) or (${t.priceMinor} between 0 and 100000000000 and ${t.currency} ~ '^[A-Z]{3}$'), false)`,
    ),
    check("warranties_items_months_range", sql`${t.warrantyMonths} is null or ${t.warrantyMonths} between 1 and 600`),
    check("warranties_items_ends_after_purchase", sql`${t.endsOn} >= ${t.purchasedOn}`),
    check("warranties_items_serial_length", sql`char_length(${t.serialNumber}) <= 100`),
    check("warranties_items_notes_length", sql`char_length(${t.notes}) <= 2000`),
  ],
)

/**
 * Files linked to a purchase: the receipt, an invoice, the warranty card, the
 * manual. Deleting the file removes the link; deleting the purchase leaves the
 * file in Files. RLS only lets a link point at the viewer's own file.
 */
export const warrantiesFiles = pgTable(
  "warranties_files",
  {
    ownerId: ownerId(),
    itemId: uuid("item_id").notNull(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => filesFiles.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: warrantyFileKinds }).notNull().default("other"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "warranties_files_pkey", columns: [t.itemId, t.fileId] }),
    // With owner_id in the key, a link can only belong to the owner's own purchase.
    foreignKey({
      name: "warranties_files_item_fk",
      columns: [t.ownerId, t.itemId],
      foreignColumns: [warrantiesItems.ownerId, warrantiesItems.id],
    }).onDelete("cascade"),
    index("warranties_files_file_idx").on(t.fileId),
    index("warranties_files_owner_idx").on(t.ownerId),
    check("warranties_files_kind_valid", sql`${t.kind} in (${list(warrantyFileKinds)})`),
  ],
)

/** The claim log: when it was claimed, what happened, and how it ended. */
export const warrantiesClaims = pgTable(
  "warranties_claims",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    itemId: uuid("item_id").notNull(),
    claimedOn: date("claimed_on", { mode: "string" }).notNull(),
    /** What happened ("the battery stopped charging"). */
    issue: text("issue").notNull(),
    outcome: text("outcome", { enum: warrantyClaimOutcomes }).notNull().default("open"),
    /** What the shop said or did. */
    resolution: text("resolution").notNull().default(""),
    resolvedOn: date("resolved_on", { mode: "string" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "warranties_claims_item_fk",
      columns: [t.ownerId, t.itemId],
      foreignColumns: [warrantiesItems.ownerId, warrantiesItems.id],
    }).onDelete("cascade"),
    index("warranties_claims_item_idx").on(t.itemId, t.claimedOn),
    index("warranties_claims_owner_idx").on(t.ownerId),
    check("warranties_claims_issue_length", sql`char_length(${t.issue}) between 1 and 1000`),
    check("warranties_claims_outcome_valid", sql`${t.outcome} in (${list(warrantyClaimOutcomes)})`),
    check("warranties_claims_resolution_length", sql`char_length(${t.resolution}) <= 1000`),
    check(
      "warranties_claims_resolved_valid",
      sql`coalesce((${t.outcome} = 'open' and ${t.resolvedOn} is null) or (${t.outcome} <> 'open' and (${t.resolvedOn} is null or ${t.resolvedOn} >= ${t.claimedOn})), false)`,
    ),
  ],
)
