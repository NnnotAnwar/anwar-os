import { sql } from "drizzle-orm"
import { boolean, check, date, foreignKey, index, integer, pgTable, primaryKey, text, time, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { calendarEvents } from "./calendar"
import { feedbackItems } from "./feedback"

// osbot: the platform's own Telegram bot (bots/osbot). The bot never connects to
// Postgres; it calls /api/internal/osbot/*, which acts as the site owner through
// withViewer(), so these tables follow the usual owner-scoped RLS.
// Triggers, RLS and grants: db/modules/osbot.sql.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

/** The bot's last sign of life (one row per owner), shown in Settings → Telegram. */
export const osbotHeartbeats = pgTable(
  "osbot_heartbeats",
  {
    ownerId: ownerId().primaryKey(),
    version: text("version").notNull().default("dev"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    lastBeatAt: timestamp("last_beat_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("osbot_heartbeats_version_length", sql`char_length(${t.version}) between 1 and 80`)],
)

/**
 * One row per reminder notification the bot has sent, so polling is idempotent.
 * Keyed by event + occurrence start + minutes before: reminder rows are replaced
 * whenever an event is saved, so their ids are not stable, but "30 minutes before
 * the 14:00 occurrence" is. Moving an event to another time makes a new key, so
 * the moved occurrence is reminded again.
 */
export const calendarReminderDeliveries = pgTable(
  "calendar_reminder_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    eventId: uuid("event_id").notNull(),
    occurrenceStart: timestamp("occurrence_start", { withTimezone: true }).notNull(),
    minutesBefore: integer("minutes_before").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "calendar_reminder_deliveries_event_fk",
      columns: [t.ownerId, t.eventId],
      foreignColumns: [calendarEvents.ownerId, calendarEvents.id],
    }).onDelete("cascade"),
    unique("calendar_reminder_deliveries_key").on(t.eventId, t.occurrenceStart, t.minutesBefore),
    index("calendar_reminder_deliveries_owner_delivered_idx").on(t.ownerId, t.deliveredAt),
    check("calendar_reminder_deliveries_minutes_range", sql`${t.minutesBefore} between 0 and 40320`),
  ],
)

/** New feedback the owner has already been told about (by osbot or the web's direct notify). */
export const osbotFeedbackAlerts = pgTable(
  "osbot_feedback_alerts",
  {
    feedbackId: uuid("feedback_id")
      .primaryKey()
      .references(() => feedbackItems.id, { onDelete: "cascade" }),
    ownerId: ownerId(),
    channel: text("channel", { enum: ["osbot", "direct"] }).notNull().default("osbot"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("osbot_feedback_alerts_channel_valid", sql`${t.channel} in ('osbot', 'direct')`)],
)

// One kind per line, so branches that add kinds merge cleanly; the CHECK
// constraint below is built from this list.
export const osbotDeliveryKinds = [
  "payment",
  "weekly",
  "budget-limit",
  "monthly",
  "brief",
  "journal",
  "document",
  "closing",
  "tips",
  "task",
  "birthday",
  "people-nudge",
  "maintenance",
  "trip",
  "loan",
  "parcel",
  "warranty",
  "price",
  "rain",
  "air",
] as const
export type OsbotDeliveryKind = (typeof osbotDeliveryKinds)[number]

/**
 * Digests osbot has already sent, so its scheduled messages go out once even
 * when the bot restarts: "payment" = the reminder the day before a recurring
 * charge (key `<recurring id>:<charge date>`), "weekly" = the Sunday review
 * (key = the week's Monday, `2026-11-16`), "budget-limit" = a Budget category
 * reaching 90 % or 100 % of its monthly limit (key `<category id>:<YYYY-MM>:<90|100>`),
 * "monthly" = the report on the 1st (key = the reported month, `2026-10`),
 * "brief" = the morning brief (key = the owner's day, `2026-11-25`),
 * "journal" = the evening "How was today?" question (key = the day it asks about).
 * "document" = a document expiry reminder (key `<document id>:<expires on>:<90|…|0|expired|snooze-<date>>`).
 * "closing" = osbot's closing checklist on a work day (key = the day, `2026-12-11`).
 * "task" = a reminder at a task's due time (key `<task id>:<due date>T<HH:MM>`).
 * "tips" = the expense bot's "Tips today?" after a shift (key = the day).
 * "birthday" = a People birthday reminder (key `<person id>:<birthday date>:<3|0>`).
 * "people-nudge" = People's weekly "you haven't been in touch with…" card (key = the week's Monday).
 * "maintenance" = a maintenance reminder (key `<item id>:<due on>:<window|due|snooze-<date>>`).
 * "trip" = the evening before a trip leaves (key `<trip id>:<starts on>`).
 * "loan" = a Lent & borrowed reminder (key `<loan id>:<remind on>`).
 * "parcel" = a parcel's status changed (key `<parcel id>:<status>`): once per status.
 * "warranty" = a warranty about to end (key `<item id>:<ends on>:<30|7>`).
 * "price" = a price watch's drop / target / back-in-stock card (key `<watch id>:<history point id>`).
 * "rain" = a rain / snow / storm alert (key = the episode's local start at the weather place, `2026-12-22T16:45`).
 * "air" = a bad-air alert, at most once a day (key = the owner's day, `2026-12-22`).
 * Pruned after 60 days ("document" rows after 800, longer than any reminder offset; "maintenance" after 400).
 */
export const osbotDeliveries = pgTable(
  "osbot_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    kind: text("kind", { enum: osbotDeliveryKinds }).notNull(),
    key: text("key").notNull(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("osbot_deliveries_key").on(t.ownerId, t.kind, t.key),
    index("osbot_deliveries_owner_delivered_idx").on(t.ownerId, t.deliveredAt),
    // Derived from the list above, so adding a kind is a one-line change.
    check("osbot_deliveries_kind_valid", sql`${t.kind} in (${sql.raw(osbotDeliveryKinds.map((k) => `'${k}'`).join(", "))})`),
    check("osbot_deliveries_key_length", sql`char_length(${t.key}) between 1 and 120`),
  ],
)

/**
 * The owner's osbot settings, one row per owner (no row = the defaults): the
 * morning brief, on by default at 08:00 the owner's time, and its AI "Plan for
 * today" (on by default; written only when ANTHROPIC_API_KEY is set). Settings → Telegram.
 */
export const osbotSettings = pgTable("osbot_settings", {
  ownerId: ownerId().primaryKey(),
  briefEnabled: boolean("brief_enabled").notNull().default(true),
  briefTime: time("brief_time").notNull().default("08:00"),
  briefPlan: boolean("brief_plan").notNull().default(true),
  /**
   * "Sign in from Telegram" (the Mini Apps at /tg): off until the owner turns
   * it on. Read by src/lib/telegram-sign-in.ts as the owner, before any session.
   */
  telegramSignIn: boolean("telegram_sign_in").notNull().default(false),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * The morning brief's AI "Plan for today", one row per owner and local day, so
 * Claude writes it at most once a day: /brief, 🔄 Refresh and the scheduled
 * send all read this row. A request claims the day (insert, attempts = 1)
 * before it calls Claude; `plan` stays null until an answer arrives. A failed
 * attempt may be retried a few minutes later, at most a few times a day
 * (src/modules/osbot/brief-plan.ts). Rows older than 30 days are pruned.
 */
export const osbotBriefPlans = pgTable(
  "osbot_brief_plans",
  {
    ownerId: ownerId(),
    day: date("day").notNull(),
    plan: text("plan"),
    attempts: integer("attempts").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "osbot_brief_plans_pkey", columns: [t.ownerId, t.day] }),
    check("osbot_brief_plans_plan_length", sql`${t.plan} is null or char_length(${t.plan}) between 1 and 1000`),
    check("osbot_brief_plans_attempts_range", sql`${t.attempts} between 1 and 10`),
  ],
)
