CREATE TABLE "parcels_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"parcel_id" uuid NOT NULL,
	"source" text DEFAULT 'carrier' NOT NULL,
	"day" date NOT NULL,
	"time" text,
	"status" text,
	"text" text NOT NULL,
	"location" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parcels_events_source_valid" CHECK ("parcels_events"."source" in ('carrier', 'manual')),
	CONSTRAINT "parcels_events_status_valid" CHECK ("parcels_events"."status" is null or "parcels_events"."status" in ('pending', 'in_transit', 'out_for_delivery', 'ready_for_pickup', 'delivered', 'exception', 'returned')),
	CONSTRAINT "parcels_events_time_shape" CHECK ("parcels_events"."time" is null or "parcels_events"."time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "parcels_events_text_length" CHECK (char_length("parcels_events"."text") between 1 and 300),
	CONSTRAINT "parcels_events_location_length" CHECK (char_length("parcels_events"."location") <= 200),
	CONSTRAINT "parcels_events_position_range" CHECK ("parcels_events"."position" between 0 and 1000)
);
--> statement-breakpoint
CREATE TABLE "parcels_parcels" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"tracking_number" text NOT NULL,
	"carrier" text DEFAULT 'other' NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"status_text" text DEFAULT '' NOT NULL,
	"status_changed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pickup_point" text DEFAULT '' NOT NULL,
	"pickup_until" date,
	"expected_on" date,
	"manual" boolean DEFAULT false NOT NULL,
	"last_checked_at" timestamp with time zone,
	"next_check_at" timestamp with time zone,
	"check_error" text DEFAULT '' NOT NULL,
	"failures" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "parcels_parcels_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "parcels_parcels_owner_number_key" UNIQUE("owner_id","tracking_number"),
	CONSTRAINT "parcels_parcels_number_shape" CHECK ("parcels_parcels"."tracking_number" ~ '^[A-Z0-9]{4,40}$'),
	CONSTRAINT "parcels_parcels_carrier_valid" CHECK ("parcels_parcels"."carrier" in ('packeta', 'ceska_posta', 'ppl', 'dpd', 'gls', 'dhl', 'other')),
	CONSTRAINT "parcels_parcels_status_valid" CHECK ("parcels_parcels"."status" in ('pending', 'in_transit', 'out_for_delivery', 'ready_for_pickup', 'delivered', 'exception', 'returned')),
	CONSTRAINT "parcels_parcels_label_length" CHECK (char_length("parcels_parcels"."label") <= 80),
	CONSTRAINT "parcels_parcels_status_text_length" CHECK (char_length("parcels_parcels"."status_text") <= 300),
	CONSTRAINT "parcels_parcels_pickup_point_length" CHECK (char_length("parcels_parcels"."pickup_point") <= 200),
	CONSTRAINT "parcels_parcels_check_error_length" CHECK (char_length("parcels_parcels"."check_error") <= 300),
	CONSTRAINT "parcels_parcels_failures_range" CHECK ("parcels_parcels"."failures" between 0 and 1000)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "parcels_events" ADD CONSTRAINT "parcels_events_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcels_events" ADD CONSTRAINT "parcels_events_parcel_fk" FOREIGN KEY ("owner_id","parcel_id") REFERENCES "public"."parcels_parcels"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "parcels_parcels" ADD CONSTRAINT "parcels_parcels_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "parcels_events_parcel_idx" ON "parcels_events" USING btree ("parcel_id","day");--> statement-breakpoint
CREATE INDEX "parcels_events_owner_idx" ON "parcels_events" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "parcels_parcels_next_check_idx" ON "parcels_parcels" USING btree ("next_check_at");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip', 'loan', 'parcel'));