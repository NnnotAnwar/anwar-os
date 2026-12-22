import { sql } from "drizzle-orm"
import { boolean, check, date, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"

// Module: parcels (incoming parcels: Zásilkovna, Česká pošta, PPL, DPD, GLS,
// DHL…). Private only: nothing here is ever public (no public policy, no
// sitemap, no IndexNow, no osbot inline mode). RLS, triggers and grants live in
// the parcels RLS migration; Drizzle only describes the shape.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

/** Who delivers it. "other" = any carrier the app doesn't know: manual only. */
export const parcelCarriers = ["packeta", "ceska_posta", "ppl", "dpd", "gls", "dhl", "other"] as const
export type ParcelCarrier = (typeof parcelCarriers)[number]

/**
 * One status for every carrier: `pending` = the sender registered it, nothing
 * moved yet (also "no news"), `in_transit`, `out_for_delivery`,
 * `ready_for_pickup` (at a pickup point or a post office), `delivered`
 * (handed over or picked up), `exception` (a failed attempt, a problem),
 * `returned` (on its way back to the sender, or back).
 */
export const parcelStatuses = ["pending", "in_transit", "out_for_delivery", "ready_for_pickup", "delivered", "exception", "returned"] as const
export type ParcelStatus = (typeof parcelStatuses)[number]

/** Where an event came from: the carrier's tracking, or the owner ("Arrived", "Picked up"). */
export const parcelEventSources = ["carrier", "manual"] as const
export type ParcelEventSource = (typeof parcelEventSources)[number]

/**
 * One parcel the owner is waiting for. `status` is the latest known (the
 * carrier's, or the owner's own in manual mode); `status_changed_at` is when it
 * last changed here, which osbot's "status changed" card keys on.
 * `next_check_at` schedules the background check (null = not checked
 * automatically: a manual carrier, a final status, past 30 days). Delivered
 * parcels get `archived_at`.
 */
export const parcelsParcels = pgTable(
  "parcels_parcels",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    /** Upper case, no spaces: "Z1234567890", "DR1234567890C". */
    trackingNumber: text("tracking_number").notNull(),
    carrier: text("carrier", { enum: parcelCarriers }).notNull().default("other"),
    /** "New headphones"; empty = the carrier and number stand for it. */
    label: text("label").notNull().default(""),
    status: text("status", { enum: parcelStatuses }).notNull().default("pending"),
    /** The carrier's own words for the latest event, as it gave them. */
    statusText: text("status_text").notNull().default(""),
    statusChangedAt: timestamp("status_changed_at", { withTimezone: true }).notNull().defaultNow(),
    /** "Z-BOX Praha 5, Anděl", "Praha 1 post office": from the carrier or typed in. */
    pickupPoint: text("pickup_point").notNull().default(""),
    /** The last day it can be picked up there. */
    pickupUntil: date("pickup_until", { mode: "string" }),
    /** The carrier's expected delivery day, when it gives one. */
    expectedOn: date("expected_on", { mode: "string" }),
    /** Status set by hand last (Arrived / Picked up): checks don't overwrite it with an older carrier status. */
    manual: boolean("manual").notNull().default(false),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }),
    /** Why the last check didn't work ("Packeta doesn't know this number yet"), shown on the parcel. */
    checkError: text("check_error").notNull().default(""),
    /** Failed checks in a row, for the back-off. */
    failures: integer("failures").notNull().default(0),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of parcels_events' (owner_id, parcel_id) foreign key.
    unique("parcels_parcels_owner_id_key").on(t.ownerId, t.id),
    // Adding the same number again finds the parcel already there.
    unique("parcels_parcels_owner_number_key").on(t.ownerId, t.trackingNumber),
    index("parcels_parcels_next_check_idx").on(t.nextCheckAt),
    check("parcels_parcels_number_shape", sql`${t.trackingNumber} ~ '^[A-Z0-9]{4,40}$'`),
    check("parcels_parcels_carrier_valid", sql`${t.carrier} in (${list(parcelCarriers)})`),
    check("parcels_parcels_status_valid", sql`${t.status} in (${list(parcelStatuses)})`),
    check("parcels_parcels_label_length", sql`char_length(${t.label}) <= 80`),
    check("parcels_parcels_status_text_length", sql`char_length(${t.statusText}) <= 300`),
    check("parcels_parcels_pickup_point_length", sql`char_length(${t.pickupPoint}) <= 200`),
    check("parcels_parcels_check_error_length", sql`char_length(${t.checkError}) <= 300`),
    check("parcels_parcels_failures_range", sql`${t.failures} between 0 and 1000`),
  ],
)

/**
 * A parcel's history, newest first by (`day`, `time`, `position`). Carrier
 * events are replaced on every successful check; the owner's own ("Arrived",
 * "Picked up") stay. `day` / `time` are the carrier's local wall clock as it
 * gave them; Česká pošta gives no time.
 */
export const parcelsEvents = pgTable(
  "parcels_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    parcelId: uuid("parcel_id").notNull(),
    source: text("source", { enum: parcelEventSources }).notNull().default("carrier"),
    day: date("day", { mode: "string" }).notNull(),
    /** "14:05", or null when the carrier gives only the day. */
    time: text("time"),
    /** The status this event means, when it means one. */
    status: text("status", { enum: parcelStatuses }),
    text: text("text").notNull(),
    location: text("location").notNull().default(""),
    /** Order within the carrier's answer (0 = newest), for events of the same minute. */
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "parcels_events_parcel_fk",
      columns: [t.ownerId, t.parcelId],
      foreignColumns: [parcelsParcels.ownerId, parcelsParcels.id],
    }).onDelete("cascade"),
    index("parcels_events_parcel_idx").on(t.parcelId, t.day),
    index("parcels_events_owner_idx").on(t.ownerId),
    check("parcels_events_source_valid", sql`${t.source} in (${list(parcelEventSources)})`),
    check("parcels_events_status_valid", sql`${t.status} is null or ${t.status} in (${list(parcelStatuses)})`),
    check("parcels_events_time_shape", sql`${t.time} is null or ${t.time} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'`),
    check("parcels_events_text_length", sql`char_length(${t.text}) between 1 and 300`),
    check("parcels_events_location_length", sql`char_length(${t.location}) <= 200`),
    check("parcels_events_position_range", sql`${t.position} between 0 and 1000`),
  ],
)
