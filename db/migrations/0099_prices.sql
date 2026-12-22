CREATE TABLE "prices_points" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"watch_id" uuid NOT NULL,
	"observed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"price_minor" bigint NOT NULL,
	"currency" char(3) NOT NULL,
	"availability" text DEFAULT 'unknown' NOT NULL,
	CONSTRAINT "prices_points_price_valid" CHECK ("prices_points"."price_minor" between 1 and 1000000000000 and "prices_points"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "prices_points_availability_valid" CHECK ("prices_points"."availability" in ('in_stock', 'out_of_stock', 'preorder', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "prices_watches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"url" text NOT NULL,
	"title" text DEFAULT '' NOT NULL,
	"image_url" text DEFAULT '' NOT NULL,
	"shop" text DEFAULT '' NOT NULL,
	"price_minor" bigint,
	"currency" char(3),
	"availability" text DEFAULT 'unknown' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"alert_mode" text DEFAULT 'drop' NOT NULL,
	"target_minor" bigint,
	"active" boolean DEFAULT true NOT NULL,
	"gift_id" uuid,
	"checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"alert_point_id" uuid,
	"alert_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "prices_watches_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "prices_watches_owner_url_key" UNIQUE("owner_id","url"),
	CONSTRAINT "prices_watches_gift_key" UNIQUE("gift_id"),
	CONSTRAINT "prices_watches_url_valid" CHECK (char_length("prices_watches"."url") <= 2000 and "prices_watches"."url" ~ '^https?://[^[:space:]]+$'),
	CONSTRAINT "prices_watches_title_length" CHECK (char_length("prices_watches"."title") <= 200),
	CONSTRAINT "prices_watches_image_valid" CHECK ("prices_watches"."image_url" = '' or (char_length("prices_watches"."image_url") <= 2048 and "prices_watches"."image_url" ~ '^https?://')),
	CONSTRAINT "prices_watches_shop_length" CHECK (char_length("prices_watches"."shop") <= 80),
	CONSTRAINT "prices_watches_price_valid" CHECK (coalesce(("prices_watches"."price_minor" is null and "prices_watches"."currency" is null) or ("prices_watches"."price_minor" between 1 and 1000000000000 and "prices_watches"."currency" ~ '^[A-Z]{3}$'), false)),
	CONSTRAINT "prices_watches_availability_valid" CHECK ("prices_watches"."availability" in ('in_stock', 'out_of_stock', 'preorder', 'unknown')),
	CONSTRAINT "prices_watches_status_valid" CHECK ("prices_watches"."status" in ('pending', 'ok', 'unavailable')),
	CONSTRAINT "prices_watches_reason_valid" CHECK (coalesce(("prices_watches"."status" = 'unavailable' and "prices_watches"."reason" in ('blocked', 'robots', 'no-price', 'not-found', 'unreachable', 'invalid')) or ("prices_watches"."status" <> 'unavailable' and "prices_watches"."reason" is null), false)),
	CONSTRAINT "prices_watches_alert_mode_valid" CHECK ("prices_watches"."alert_mode" in ('drop', 'target', 'stock')),
	CONSTRAINT "prices_watches_target_valid" CHECK ("prices_watches"."target_minor" is null or "prices_watches"."target_minor" between 1 and 1000000000000),
	CONSTRAINT "prices_watches_failures_range" CHECK ("prices_watches"."failures" between 0 and 10000),
	CONSTRAINT "prices_watches_alert_valid" CHECK (("prices_watches"."alert_point_id" is null) = ("prices_watches"."alert_reason" is null) and ("prices_watches"."alert_reason" is null or "prices_watches"."alert_reason" in ('drop', 'target', 'stock')))
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "prices_points" ADD CONSTRAINT "prices_points_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices_points" ADD CONSTRAINT "prices_points_watch_fk" FOREIGN KEY ("owner_id","watch_id") REFERENCES "public"."prices_watches"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices_watches" ADD CONSTRAINT "prices_watches_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prices_watches" ADD CONSTRAINT "prices_watches_gift_id_people_gifts_id_fk" FOREIGN KEY ("gift_id") REFERENCES "public"."people_gifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "prices_points_watch_observed_idx" ON "prices_points" USING btree ("watch_id","observed_at");--> statement-breakpoint
CREATE INDEX "prices_points_owner_idx" ON "prices_points" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "prices_watches_owner_next_idx" ON "prices_watches" USING btree ("owner_id","next_check_at");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip', 'loan', 'parcel', 'warranty', 'price'));