CREATE TABLE "transport_stops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"label" text DEFAULT '' NOT NULL,
	"stop_ids" text[] NOT NULL,
	"platforms" text[] DEFAULT '{}'::text[] NOT NULL,
	"lines" text[] DEFAULT '{}'::text[] NOT NULL,
	"show_from" smallint,
	"show_until" smallint,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transport_stops_name_length" CHECK (char_length("transport_stops"."name") between 1 and 80 and char_length("transport_stops"."label") <= 60),
	CONSTRAINT "transport_stops_ids" CHECK (cardinality("transport_stops"."stop_ids") between 1 and 30 and cardinality("transport_stops"."platforms") <= 30 and cardinality("transport_stops"."lines") <= 20),
	CONSTRAINT "transport_stops_window" CHECK (coalesce(("transport_stops"."show_from" is null and "transport_stops"."show_until" is null) or ("transport_stops"."show_from" between 0 and 1439 and "transport_stops"."show_until" between 0 and 1439 and "transport_stops"."show_from" <> "transport_stops"."show_until"), false))
);
--> statement-breakpoint
ALTER TABLE "transport_stops" ADD CONSTRAINT "transport_stops_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "transport_stops_owner_position_idx" ON "transport_stops" USING btree ("owner_id","position");