import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"
import { user } from "./auth"
import { calendarEvents } from "./calendar"
import { documentsDocuments } from "./documents"
import { filesFiles, filesFolders } from "./files"

// Module: trips. Private only: nothing here is ever public (no public policy,
// no sitemap, no osbot inline mode). RLS, triggers and grants live in the
// trips RLS migration; Drizzle only describes the shape.
//
// A trip borrows from other modules instead of copying them: destinations are
// weather places, tickets are Files items (in a folder of its own), the ID
// documents it needs are Documents rows, its spending is Budget transactions
// carrying its tag, and it owns one all-day Calendar event.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/** planned / ongoing / done; a trip without one (null) follows its dates. */
export const tripStatuses = ["planned", "ongoing", "done"] as const
export type TripStatus = (typeof tripStatuses)[number]

export const tripItemKinds = ["transport", "stay", "activity", "other"] as const
export type TripItemKind = (typeof tripItemKinds)[number]

/** A destination: a place from the weather module's city search, kept as it was picked. */
export type TripDestination = { name: string; region: string; latitude: number; longitude: number; timezone: string }

/**
 * One trip. `destinations` are weather places (for the forecast), in order.
 * `status` overrides what the dates say (null = automatic). `budget_tag` is
 * the Budget tag its transactions carry (#lisbon in the expense bot); unique
 * per owner, case-insensitively. `validity_months`: how long after the return
 * a passport or ID card must still be valid (the documents check).
 * `folder_id` is its folder in Files (Trips / <name>), made on first upload;
 * `calendar_event_id` the all-day event it owns in Calendar.
 */
export const tripsTrips = pgTable(
  "trips_trips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    name: text("name").notNull(),
    destinations: jsonb("destinations").$type<TripDestination[]>().notNull().default(sql`'[]'::jsonb`),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    status: text("status", { enum: tripStatuses }),
    notes: text("notes").notNull().default(""),
    coverFileId: uuid("cover_file_id").references(() => filesFiles.id, { onDelete: "set null" }),
    folderId: uuid("folder_id").references(() => filesFolders.id, { onDelete: "set null" }),
    calendarEventId: uuid("calendar_event_id").references(() => calendarEvents.id, { onDelete: "set null" }),
    budgetTag: text("budget_tag").notNull(),
    plannedBudgetMinor: bigint("planned_budget_minor", { mode: "number" }),
    plannedCurrency: char("planned_currency", { length: 3 }),
    validityMonths: integer("validity_months").notNull().default(6),
    ...timestamps(),
  },
  (t) => [
    // The target of the (owner_id, trip_id) foreign keys below.
    unique("trips_trips_owner_id_key").on(t.ownerId, t.id),
    uniqueIndex("trips_trips_owner_tag_key").on(t.ownerId, sql`lower(${t.budgetTag})`),
    uniqueIndex("trips_trips_calendar_event_key").on(t.calendarEventId),
    index("trips_trips_owner_dates_idx").on(t.ownerId, t.startsOn),
    check("trips_trips_name_length", sql`char_length(${t.name}) between 1 and 80`),
    check("trips_trips_dates", sql`${t.endsOn} >= ${t.startsOn} and ${t.endsOn} - ${t.startsOn} <= 365`),
    check("trips_trips_status_valid", sql`${t.status} is null or ${t.status} in ('planned', 'ongoing', 'done')`),
    check("trips_trips_notes_length", sql`char_length(${t.notes}) <= 5000`),
    check(
      "trips_trips_destinations_valid",
      sql`jsonb_typeof(${t.destinations}) = 'array' and jsonb_array_length(${t.destinations}) <= 10`,
    ),
    check("trips_trips_budget_tag_shape", sql`${t.budgetTag} ~ '^[[:alnum:]_-]{1,40}$'`),
    check(
      "trips_trips_planned_budget",
      sql`(${t.plannedBudgetMinor} is null) = (${t.plannedCurrency} is null) and (${t.plannedBudgetMinor} is null or ${t.plannedBudgetMinor} between 0 and 100000000000) and (${t.plannedCurrency} is null or ${t.plannedCurrency} ~ '^[A-Z]{3}$')`,
    ),
    check("trips_trips_validity_months", sql`${t.validityMonths} between 0 and 24`),
  ],
)

/**
 * The plan: items on the trip's days. `ends_on` is for what spans days (a
 * stay's check-out, a night train). Times are the place's wall clock.
 */
export const tripsItems = pgTable(
  "trips_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    tripId: uuid("trip_id").notNull(),
    kind: text("kind", { enum: tripItemKinds }).notNull().default("activity"),
    title: text("title").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    startTime: time("start_time"),
    endsOn: date("ends_on", { mode: "string" }),
    endTime: time("end_time"),
    address: text("address").notNull().default(""),
    bookingRef: text("booking_ref").notNull().default(""),
    url: text("url").notNull().default(""),
    notes: text("notes").notNull().default(""),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: "trips_items_trip_fk",
      columns: [t.ownerId, t.tripId],
      foreignColumns: [tripsTrips.ownerId, tripsTrips.id],
    }).onDelete("cascade"),
    index("trips_items_trip_day_idx").on(t.tripId, t.day),
    index("trips_items_owner_idx").on(t.ownerId),
    check("trips_items_kind_valid", sql`${t.kind} in ('transport', 'stay', 'activity', 'other')`),
    check("trips_items_title_length", sql`char_length(${t.title}) between 1 and 200`),
    check("trips_items_ends_after_start", sql`${t.endsOn} is null or ${t.endsOn} >= ${t.day}`),
    check("trips_items_address_length", sql`char_length(${t.address}) <= 300`),
    check("trips_items_booking_ref_length", sql`char_length(${t.bookingRef}) <= 100`),
    check("trips_items_url_shape", sql`${t.url} = '' or (${t.url} ~ '^https?://' and char_length(${t.url}) <= 2000)`),
    check("trips_items_notes_length", sql`char_length(${t.notes}) <= 2000`),
  ],
)

/**
 * Tickets and bookings: Files items attached to a trip. Deleting the file
 * removes the link; deleting the trip leaves the file in Files. RLS only lets
 * a link point at the viewer's own file.
 */
export const tripsFiles = pgTable(
  "trips_files",
  {
    ownerId: ownerId(),
    tripId: uuid("trip_id").notNull(),
    fileId: uuid("file_id")
      .notNull()
      .references(() => filesFiles.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "trips_files_pkey", columns: [t.tripId, t.fileId] }),
    foreignKey({
      name: "trips_files_trip_fk",
      columns: [t.ownerId, t.tripId],
      foreignColumns: [tripsTrips.ownerId, tripsTrips.id],
    }).onDelete("cascade"),
    index("trips_files_file_idx").on(t.fileId),
    index("trips_files_owner_idx").on(t.ownerId),
  ],
)

/** The ID documents a trip needs (Documents rows), for the expiry check. */
export const tripsDocuments = pgTable(
  "trips_documents",
  {
    ownerId: ownerId(),
    tripId: uuid("trip_id").notNull(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documentsDocuments.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "trips_documents_pkey", columns: [t.tripId, t.documentId] }),
    foreignKey({
      name: "trips_documents_trip_fk",
      columns: [t.ownerId, t.tripId],
      foreignColumns: [tripsTrips.ownerId, tripsTrips.id],
    }).onDelete("cascade"),
    index("trips_documents_document_idx").on(t.documentId),
    index("trips_documents_owner_idx").on(t.ownerId),
  ],
)

/** The packing list: one row per thing to pack, ticked off as it goes in the bag. */
export const tripsPacking = pgTable(
  "trips_packing",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    tripId: uuid("trip_id").notNull(),
    text: text("text").notNull(),
    checked: boolean("checked").notNull().default(false),
    position: integer("position").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    foreignKey({
      name: "trips_packing_trip_fk",
      columns: [t.ownerId, t.tripId],
      foreignColumns: [tripsTrips.ownerId, tripsTrips.id],
    }).onDelete("cascade"),
    index("trips_packing_trip_idx").on(t.tripId, t.position),
    index("trips_packing_owner_idx").on(t.ownerId),
    check("trips_packing_text_length", sql`char_length(${t.text}) between 1 and 120`),
  ],
)

/**
 * The owner's own packing templates (built-in ones — weekend, beach, winter —
 * live in the code). Copying one into a trip adds its items; the template
 * stays as it was.
 */
export const tripsPackingTemplates = pgTable(
  "trips_packing_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    name: text("name").notNull(),
    items: text("items").array().notNull().default(sql`'{}'::text[]`),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("trips_packing_templates_owner_name_key").on(t.ownerId, sql`lower(${t.name})`),
    check("trips_packing_templates_name_length", sql`char_length(${t.name}) between 1 and 60`),
    check(
      "trips_packing_templates_items_valid",
      sql`cardinality(${t.items}) <= 200 and array_position(${t.items}, null) is null`,
    ),
  ],
)
