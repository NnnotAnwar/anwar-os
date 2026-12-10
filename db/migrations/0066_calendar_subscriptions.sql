CREATE TABLE "calendar_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"url" text NOT NULL,
	"category" text DEFAULT 'work' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"etag" text,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"event_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_subscriptions_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "calendar_subscriptions_name_length" CHECK (char_length("calendar_subscriptions"."name") between 1 and 80),
	CONSTRAINT "calendar_subscriptions_url_shape" CHECK ("calendar_subscriptions"."url" ~ '^https://' and char_length("calendar_subscriptions"."url") <= 2000),
	CONSTRAINT "calendar_subscriptions_error_length" CHECK (char_length("calendar_subscriptions"."last_error") <= 500),
	CONSTRAINT "calendar_subscriptions_category_valid" CHECK ("calendar_subscriptions"."category" in ('personal', 'work', 'health', 'social', 'travel', 'birthday', 'deadline'))
);
--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN "subscription_id" uuid;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD COLUMN "external_uid" text;--> statement-breakpoint
ALTER TABLE "calendar_subscriptions" ADD CONSTRAINT "calendar_subscriptions_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_subscriptions_owner_idx" ON "calendar_subscriptions" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_subscription_fk" FOREIGN KEY ("owner_id","subscription_id") REFERENCES "public"."calendar_subscriptions"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_subscription_uid_key" UNIQUE("subscription_id","external_uid");--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_external_pair" CHECK (("calendar_events"."subscription_id" is null) = ("calendar_events"."external_uid" is null));--> statement-breakpoint
ALTER TABLE "calendar_events" ADD CONSTRAINT "calendar_events_external_uid_length" CHECK (char_length("calendar_events"."external_uid") <= 300);