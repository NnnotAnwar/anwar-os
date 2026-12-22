import { sql } from "drizzle-orm"
import { check, index, integer, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"

// Module: transport (Prague public transport departures from Golemio).
// Private only. RLS, the updated_at trigger and grants live in the module's
// RLS migration; Drizzle only describes the shape.

/**
 * A saved stop: which platforms (GTFS stop ids from Golemio) to show
 * departures from, under the stop's name or the owner's label ("Home →
 * work"). `lines` keeps only those lines (empty = all). `show_from` /
 * `show_until` (minutes since midnight, owner's clock) limit when the stop
 * shows on Today; both null = always; from > until wraps past midnight.
 * `position` orders them: the first is the one in osbot's morning brief.
 */
export const transportStops = pgTable(
  "transport_stops",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: text("owner_id")
      .notNull()
      .default(sql`app.current_user_id()`)
      .references(() => user.id, { onDelete: "cascade" }),
    /** Golemio's stop name: "Malostranská". */
    name: text("name").notNull(),
    label: text("label").notNull().default(""),
    stopIds: text("stop_ids").array().notNull(),
    /** The chosen platforms' codes ("A", "B"), for display; empty = the whole stop. */
    platforms: text("platforms").array().notNull().default(sql`'{}'::text[]`),
    lines: text("lines").array().notNull().default(sql`'{}'::text[]`),
    showFrom: smallint("show_from"),
    showUntil: smallint("show_until"),
    position: integer("position").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("transport_stops_owner_position_idx").on(t.ownerId, t.position),
    check("transport_stops_name_length", sql`char_length(${t.name}) between 1 and 80 and char_length(${t.label}) <= 60`),
    check("transport_stops_ids", sql`cardinality(${t.stopIds}) between 1 and 30 and cardinality(${t.platforms}) <= 30 and cardinality(${t.lines}) <= 20`),
    check(
      "transport_stops_window",
      // coalesce: one null bound would make the comparison null, which a check lets through.
      sql`coalesce((${t.showFrom} is null and ${t.showUntil} is null) or (${t.showFrom} between 0 and 1439 and ${t.showUntil} between 0 and 1439 and ${t.showFrom} <> ${t.showUntil}), false)`,
    ),
  ],
)
