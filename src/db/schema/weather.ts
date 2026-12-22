import { sql } from "drizzle-orm"
import { boolean, check, date, doublePrecision, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core"
import { user } from "./auth"

// Module: weather. RLS, the updated_at triggers and grants live in
// db/migrations/*_weather_settings_rls.sql and *_weather_alerts_rls.sql;
// Drizzle only describes the shape.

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

/** "07:00"–"09:30", the owner's clock; validated by src/modules/weather/lib/alert-settings.ts. */
type TimeWindow = { from: string; to: string }

/**
 * osbot's rain and air alerts (src/modules/weather/osbot.ts): on/off, the
 * alert windows per weekday group, "before events with a place", and the day
 * muted from a Telegram alert. One row per owner; no row = the defaults (on,
 * weekdays 07:00–09:30 and 16:00–20:00). Its own table, not columns on
 * weather_settings: resetting the place deletes that row.
 */
export const weatherAlertSettings = pgTable(
  "weather_alert_settings",
  {
    ownerId: text("owner_id")
      .primaryKey()
      .default(sql`app.current_user_id()`)
      .references(() => user.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(true),
    air: boolean("air").notNull().default(true),
    weekdays: jsonb("weekdays")
      .$type<TimeWindow[]>()
      .notNull()
      .default(sql`'[{"from":"07:00","to":"09:30"},{"from":"16:00","to":"20:00"}]'::jsonb`),
    weekend: jsonb("weekend").$type<TimeWindow[]>().notNull().default(sql`'[]'::jsonb`),
    beforeEvents: boolean("before_events").notNull().default(true),
    mutedOn: date("muted_on"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check(
      "weather_alert_settings_windows",
      sql`jsonb_typeof(${t.weekdays}) = 'array' and jsonb_array_length(${t.weekdays}) <= 3 and jsonb_typeof(${t.weekend}) = 'array' and jsonb_array_length(${t.weekend}) <= 3`,
    ),
  ],
)
