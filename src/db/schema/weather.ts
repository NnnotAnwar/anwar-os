import { sql } from "drizzle-orm"
import { check, doublePrecision, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { user } from "./auth"

// Module: weather. RLS, the updated_at trigger and grants live in
// db/migrations/*_weather_settings_rls.sql; Drizzle only describes the shape.

/**
 * Where the owner's weather is for (Today, the Weather page, osbot's morning
 * brief). One row per owner, written from the city search; no row means the
 * default place (Prague).
 */
export const weatherSettings = pgTable(
  "weather_settings",
  {
    ownerId: text("owner_id")
      .primaryKey()
      .default(sql`app.current_user_id()`)
      .references(() => user.id, { onDelete: "cascade" }),
    /** "Prague". */
    place: text("place").notNull(),
    /** "Prague, Czechia": the region and country, to tell namesakes apart. */
    region: text("region").notNull().default(""),
    latitude: doublePrecision("latitude").notNull(),
    longitude: doublePrecision("longitude").notNull(),
    /** The place's IANA zone, from the geocoder; the forecast's hours are in it. */
    timezone: text("timezone").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "weather_settings_place",
      sql`char_length(${t.place}) between 1 and 80 and char_length(${t.region}) <= 120 and char_length(${t.timezone}) between 1 and 64`,
    ),
    check("weather_settings_coordinates", sql`${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180`),
  ],
)
