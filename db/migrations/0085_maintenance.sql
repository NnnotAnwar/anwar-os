CREATE TABLE "maintenance_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"title" text NOT NULL,
	"category" text DEFAULT 'other' NOT NULL,
	"schedule" text NOT NULL,
	"every" integer,
	"unit" text,
	"yearly_month" integer,
	"yearly_day" integer,
	"due_on" date NOT NULL,
	"remind_days" integer DEFAULT 7 NOT NULL,
	"cost_minor" bigint,
	"currency" char(3),
	"link" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"snoozed_until" date,
	"reminders_from" date DEFAULT current_date NOT NULL,
	"completed_on" date,
	"template" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_items_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "maintenance_items_title_length" CHECK (char_length("maintenance_items"."title") between 1 and 80),
	CONSTRAINT "maintenance_items_category_valid" CHECK ("maintenance_items"."category" in ('car', 'home', 'health', 'money', 'admin', 'other')),
	CONSTRAINT "maintenance_items_schedule_valid" CHECK (coalesce(("maintenance_items"."schedule" = 'interval' and "maintenance_items"."every" between 1 and 999 and "maintenance_items"."unit" in ('day', 'week', 'month', 'year') and "maintenance_items"."yearly_month" is null and "maintenance_items"."yearly_day" is null)
        or ("maintenance_items"."schedule" = 'yearly' and "maintenance_items"."every" is null and "maintenance_items"."unit" is null and "maintenance_items"."yearly_month" between 1 and 12 and "maintenance_items"."yearly_day" between 1 and 31)
        or ("maintenance_items"."schedule" = 'once' and "maintenance_items"."every" is null and "maintenance_items"."unit" is null and "maintenance_items"."yearly_month" is null and "maintenance_items"."yearly_day" is null), false)),
	CONSTRAINT "maintenance_items_completed_once" CHECK ("maintenance_items"."completed_on" is null or "maintenance_items"."schedule" = 'once'),
	CONSTRAINT "maintenance_items_remind_days_range" CHECK ("maintenance_items"."remind_days" between 0 and 365),
	CONSTRAINT "maintenance_items_cost_valid" CHECK (coalesce(("maintenance_items"."cost_minor" is null and "maintenance_items"."currency" is null) or ("maintenance_items"."cost_minor" between 0 and 100000000000 and "maintenance_items"."currency" ~ '^[A-Z]{3}$'), false)),
	CONSTRAINT "maintenance_items_link_valid" CHECK ("maintenance_items"."link" = '' or (char_length("maintenance_items"."link") <= 2000 and "maintenance_items"."link" ~ '^https?://[^[:space:]]+$')),
	CONSTRAINT "maintenance_items_notes_length" CHECK (char_length("maintenance_items"."notes") <= 2000),
	CONSTRAINT "maintenance_items_template_length" CHECK ("maintenance_items"."template" is null or char_length("maintenance_items"."template") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "maintenance_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text DEFAULT 'done' NOT NULL,
	"done_on" date NOT NULL,
	"due_on" date,
	"cost_minor" bigint,
	"currency" char(3),
	"note" text DEFAULT '' NOT NULL,
	"file_id" uuid,
	"budget_transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_log_kind_valid" CHECK ("maintenance_log"."kind" in ('done', 'skipped')),
	CONSTRAINT "maintenance_log_cost_valid" CHECK (coalesce(("maintenance_log"."cost_minor" is null and "maintenance_log"."currency" is null) or ("maintenance_log"."cost_minor" between 0 and 100000000000 and "maintenance_log"."currency" ~ '^[A-Z]{3}$'), false)),
	CONSTRAINT "maintenance_log_note_length" CHECK (char_length("maintenance_log"."note") <= 500)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "maintenance_items" ADD CONSTRAINT "maintenance_items_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_log" ADD CONSTRAINT "maintenance_log_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_log" ADD CONSTRAINT "maintenance_log_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_log" ADD CONSTRAINT "maintenance_log_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."maintenance_items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_items_owner_due_idx" ON "maintenance_items" USING btree ("owner_id","due_on");--> statement-breakpoint
CREATE INDEX "maintenance_log_item_done_idx" ON "maintenance_log" USING btree ("item_id","done_on");--> statement-breakpoint
CREATE INDEX "maintenance_log_owner_idx" ON "maintenance_log" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "maintenance_log_file_idx" ON "maintenance_log" USING btree ("file_id");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance'));