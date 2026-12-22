import { sql } from "drizzle-orm"
import { bigint, boolean, char, check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core"
import { user } from "./auth"
import { peopleGifts } from "./people"

// Module: prices (a price watch for product pages). Private only: nothing here
// is ever public, in the sitemap, IndexNow or osbot's inline mode. RLS,
// triggers and grants live in the module's RLS migration; Drizzle only
// describes the shape. Money is bigint minor units + ISO 4217.

const ownerId = () =>
  text("owner_id")
    .notNull()
    .default(sql`app.current_user_id()`)
    .references(() => user.id, { onDelete: "cascade" })

const list = (values: readonly string[]) => sql.raw(values.map((v) => `'${v}'`).join(", "))

export const priceAvailabilities = ["in_stock", "out_of_stock", "preorder", "unknown"] as const
export const priceWatchStatuses = ["pending", "ok", "unavailable"] as const
export const priceUnavailableReasons = ["blocked", "robots", "no-price", "not-found", "unreachable", "invalid"] as const
export const priceAlertModes = ["drop", "target", "stock"] as const
export const priceAlertReasons = ["drop", "target", "stock"] as const

/**
 * One watched product page. The price, title, picture and stock come from the
 * page's structured data at the last good check; `status` says whether that
 * worked ("unavailable" + `reason` = blocked, robots.txt, no structured price…:
 * check it by hand). `next_check_at` is when the background check (osbot's
 * loop → /api/internal/osbot/prices/check) may fetch it again. `alert_point_id`
 * is the history point of a change worth a Telegram card (`alert_reason`);
 * osbot_deliveries (kind "price", key `<watch id>:<point id>`) says it was
 * sent. A gift idea in People can own a watch (`gift_id`); the watch then
 * keeps the idea's price up to date.
 */
export const pricesWatches = pgTable(
  "prices_watches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    imageUrl: text("image_url").notNull().default(""),
    shop: text("shop").notNull().default(""),
    priceMinor: bigint("price_minor", { mode: "number" }),
    currency: char("currency", { length: 3 }),
    availability: text("availability", { enum: priceAvailabilities }).notNull().default("unknown"),
    status: text("status", { enum: priceWatchStatuses }).notNull().default("pending"),
    reason: text("reason", { enum: priceUnavailableReasons }),
    alertMode: text("alert_mode", { enum: priceAlertModes }).notNull().default("drop"),
    /** In the watch's currency; only "target" alerts use it. */
    targetMinor: bigint("target_minor", { mode: "number" }),
    active: boolean("active").notNull().default(true),
    giftId: uuid("gift_id").references(() => peopleGifts.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
    nextCheckAt: timestamp("next_check_at", { withTimezone: true }).notNull().defaultNow(),
    /** Transient failures in a row (timeouts, 5xx). */
    failures: integer("failures").notNull().default(0),
    alertPointId: uuid("alert_point_id"),
    alertReason: text("alert_reason", { enum: priceAlertReasons }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The target of prices_points' (owner_id, watch_id) foreign key.
    unique("prices_watches_owner_id_key").on(t.ownerId, t.id),
    // One watch per page; watching it again finds the same one.
    unique("prices_watches_owner_url_key").on(t.ownerId, t.url),
    unique("prices_watches_gift_key").on(t.giftId),
    index("prices_watches_owner_next_idx").on(t.ownerId, t.nextCheckAt),
    check("prices_watches_url_valid", sql`char_length(${t.url}) <= 2000 and ${t.url} ~ '^https?://[^[:space:]]+$'`),
    check("prices_watches_title_length", sql`char_length(${t.title}) <= 200`),
    check("prices_watches_image_valid", sql`${t.imageUrl} = '' or (char_length(${t.imageUrl}) <= 2048 and ${t.imageUrl} ~ '^https?://')`),
    check("prices_watches_shop_length", sql`char_length(${t.shop}) <= 80`),
    check(
      "prices_watches_price_valid",
      sql`coalesce((${t.priceMinor} is null and ${t.currency} is null) or (${t.priceMinor} between 1 and 1000000000000 and ${t.currency} ~ '^[A-Z]{3}$'), false)`,
    ),
    check("prices_watches_availability_valid", sql`${t.availability} in (${list(priceAvailabilities)})`),
    check("prices_watches_status_valid", sql`${t.status} in (${list(priceWatchStatuses)})`),
    check(
      "prices_watches_reason_valid",
      sql`coalesce((${t.status} = 'unavailable' and ${t.reason} in (${list(priceUnavailableReasons)})) or (${t.status} <> 'unavailable' and ${t.reason} is null), false)`,
    ),
    check("prices_watches_alert_mode_valid", sql`${t.alertMode} in (${list(priceAlertModes)})`),
    check("prices_watches_target_valid", sql`${t.targetMinor} is null or ${t.targetMinor} between 1 and 1000000000000`),
    check("prices_watches_failures_range", sql`${t.failures} between 0 and 10000`),
    check(
      "prices_watches_alert_valid",
      sql`(${t.alertPointId} is null) = (${t.alertReason} is null) and (${t.alertReason} is null or ${t.alertReason} in (${list(priceAlertReasons)}))`,
    ),
  ],
)

/**
 * The price history: a point when the price or the stock changed, else at
 * most one a day (lib/watch.ts needsPoint), for the chart, the lowest price
 * ever and the % change.
 */
export const pricesPoints = pgTable(
  "prices_points",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerId: ownerId(),
    watchId: uuid("watch_id").notNull(),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
    priceMinor: bigint("price_minor", { mode: "number" }).notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    availability: text("availability", { enum: priceAvailabilities }).notNull().default("unknown"),
  },
  (t) => [
    // With owner_id in the key, a point can only belong to the owner's own watch.
    foreignKey({
      name: "prices_points_watch_fk",
      columns: [t.ownerId, t.watchId],
      foreignColumns: [pricesWatches.ownerId, pricesWatches.id],
    }).onDelete("cascade"),
    index("prices_points_watch_observed_idx").on(t.watchId, t.observedAt),
    index("prices_points_owner_idx").on(t.ownerId),
    check("prices_points_price_valid", sql`${t.priceMinor} between 1 and 1000000000000 and ${t.currency} ~ '^[A-Z]{3}$'`),
    check("prices_points_availability_valid", sql`${t.availability} in (${list(priceAvailabilities)})`),
  ],
)
