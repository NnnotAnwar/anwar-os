CREATE TABLE "trips_documents" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"trip_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_documents_pkey" PRIMARY KEY("trip_id","document_id")
);
--> statement-breakpoint
CREATE TABLE "trips_files" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"trip_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_files_pkey" PRIMARY KEY("trip_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "trips_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"trip_id" uuid NOT NULL,
	"kind" text DEFAULT 'activity' NOT NULL,
	"title" text NOT NULL,
	"day" date NOT NULL,
	"start_time" time,
	"ends_on" date,
	"end_time" time,
	"address" text DEFAULT '' NOT NULL,
	"booking_ref" text DEFAULT '' NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_items_kind_valid" CHECK ("trips_items"."kind" in ('transport', 'stay', 'activity', 'other')),
	CONSTRAINT "trips_items_title_length" CHECK (char_length("trips_items"."title") between 1 and 200),
	CONSTRAINT "trips_items_ends_after_start" CHECK ("trips_items"."ends_on" is null or "trips_items"."ends_on" >= "trips_items"."day"),
	CONSTRAINT "trips_items_address_length" CHECK (char_length("trips_items"."address") <= 300),
	CONSTRAINT "trips_items_booking_ref_length" CHECK (char_length("trips_items"."booking_ref") <= 100),
	CONSTRAINT "trips_items_url_shape" CHECK ("trips_items"."url" = '' or ("trips_items"."url" ~ '^https?://' and char_length("trips_items"."url") <= 2000)),
	CONSTRAINT "trips_items_notes_length" CHECK (char_length("trips_items"."notes") <= 2000)
);
--> statement-breakpoint
CREATE TABLE "trips_packing" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"trip_id" uuid NOT NULL,
	"text" text NOT NULL,
	"checked" boolean DEFAULT false NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_packing_text_length" CHECK (char_length("trips_packing"."text") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "trips_packing_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"items" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_packing_templates_name_length" CHECK (char_length("trips_packing_templates"."name") between 1 and 60),
	CONSTRAINT "trips_packing_templates_items_valid" CHECK (cardinality("trips_packing_templates"."items") <= 200 and array_position("trips_packing_templates"."items", null) is null)
);
--> statement-breakpoint
CREATE TABLE "trips_trips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"destinations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"status" text,
	"notes" text DEFAULT '' NOT NULL,
	"cover_file_id" uuid,
	"folder_id" uuid,
	"calendar_event_id" uuid,
	"budget_tag" text NOT NULL,
	"planned_budget_minor" bigint,
	"planned_currency" char(3),
	"validity_months" integer DEFAULT 6 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trips_trips_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "trips_trips_name_length" CHECK (char_length("trips_trips"."name") between 1 and 80),
	CONSTRAINT "trips_trips_dates" CHECK ("trips_trips"."ends_on" >= "trips_trips"."starts_on" and "trips_trips"."ends_on" - "trips_trips"."starts_on" <= 365),
	CONSTRAINT "trips_trips_status_valid" CHECK ("trips_trips"."status" is null or "trips_trips"."status" in ('planned', 'ongoing', 'done')),
	CONSTRAINT "trips_trips_notes_length" CHECK (char_length("trips_trips"."notes") <= 5000),
	CONSTRAINT "trips_trips_destinations_valid" CHECK (jsonb_typeof("trips_trips"."destinations") = 'array' and jsonb_array_length("trips_trips"."destinations") <= 10),
	CONSTRAINT "trips_trips_budget_tag_shape" CHECK ("trips_trips"."budget_tag" ~ '^[[:alnum:]_-]{1,40}$'),
	CONSTRAINT "trips_trips_planned_budget" CHECK (("trips_trips"."planned_budget_minor" is null) = ("trips_trips"."planned_currency" is null) and ("trips_trips"."planned_budget_minor" is null or "trips_trips"."planned_budget_minor" between 0 and 100000000000) and ("trips_trips"."planned_currency" is null or "trips_trips"."planned_currency" ~ '^[A-Z]{3}$')),
	CONSTRAINT "trips_trips_validity_months" CHECK ("trips_trips"."validity_months" between 0 and 24)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "trips_documents" ADD CONSTRAINT "trips_documents_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_documents" ADD CONSTRAINT "trips_documents_document_id_documents_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents_documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_documents" ADD CONSTRAINT "trips_documents_trip_fk" FOREIGN KEY ("owner_id","trip_id") REFERENCES "public"."trips_trips"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_files" ADD CONSTRAINT "trips_files_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_files" ADD CONSTRAINT "trips_files_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_files" ADD CONSTRAINT "trips_files_trip_fk" FOREIGN KEY ("owner_id","trip_id") REFERENCES "public"."trips_trips"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_items" ADD CONSTRAINT "trips_items_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_items" ADD CONSTRAINT "trips_items_trip_fk" FOREIGN KEY ("owner_id","trip_id") REFERENCES "public"."trips_trips"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_packing" ADD CONSTRAINT "trips_packing_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_packing" ADD CONSTRAINT "trips_packing_trip_fk" FOREIGN KEY ("owner_id","trip_id") REFERENCES "public"."trips_trips"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_packing_templates" ADD CONSTRAINT "trips_packing_templates_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_trips" ADD CONSTRAINT "trips_trips_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_trips" ADD CONSTRAINT "trips_trips_cover_file_id_files_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_trips" ADD CONSTRAINT "trips_trips_folder_id_files_folders_id_fk" FOREIGN KEY ("folder_id") REFERENCES "public"."files_folders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trips_trips" ADD CONSTRAINT "trips_trips_calendar_event_id_calendar_events_id_fk" FOREIGN KEY ("calendar_event_id") REFERENCES "public"."calendar_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "trips_documents_document_idx" ON "trips_documents" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "trips_documents_owner_idx" ON "trips_documents" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "trips_files_file_idx" ON "trips_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "trips_files_owner_idx" ON "trips_files" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "trips_items_trip_day_idx" ON "trips_items" USING btree ("trip_id","day");--> statement-breakpoint
CREATE INDEX "trips_items_owner_idx" ON "trips_items" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "trips_packing_trip_idx" ON "trips_packing" USING btree ("trip_id","position");--> statement-breakpoint
CREATE INDEX "trips_packing_owner_idx" ON "trips_packing" USING btree ("owner_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trips_packing_templates_owner_name_key" ON "trips_packing_templates" USING btree ("owner_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "trips_trips_owner_tag_key" ON "trips_trips" USING btree ("owner_id",lower("budget_tag"));--> statement-breakpoint
CREATE UNIQUE INDEX "trips_trips_calendar_event_key" ON "trips_trips" USING btree ("calendar_event_id");--> statement-breakpoint
CREATE INDEX "trips_trips_owner_dates_idx" ON "trips_trips" USING btree ("owner_id","starts_on");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip'));