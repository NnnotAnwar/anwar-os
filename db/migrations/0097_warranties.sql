CREATE TABLE "warranties_claims" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"claimed_on" date NOT NULL,
	"issue" text NOT NULL,
	"outcome" text DEFAULT 'open' NOT NULL,
	"resolution" text DEFAULT '' NOT NULL,
	"resolved_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranties_claims_issue_length" CHECK (char_length("warranties_claims"."issue") between 1 and 1000),
	CONSTRAINT "warranties_claims_outcome_valid" CHECK ("warranties_claims"."outcome" in ('open', 'repaired', 'replaced', 'refunded', 'rejected')),
	CONSTRAINT "warranties_claims_resolution_length" CHECK (char_length("warranties_claims"."resolution") <= 1000),
	CONSTRAINT "warranties_claims_resolved_valid" CHECK (coalesce(("warranties_claims"."outcome" = 'open' and "warranties_claims"."resolved_on" is null) or ("warranties_claims"."outcome" <> 'open' and ("warranties_claims"."resolved_on" is null or "warranties_claims"."resolved_on" >= "warranties_claims"."claimed_on")), false))
);
--> statement-breakpoint
CREATE TABLE "warranties_files" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"kind" text DEFAULT 'other' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranties_files_pkey" PRIMARY KEY("item_id","file_id"),
	CONSTRAINT "warranties_files_kind_valid" CHECK ("warranties_files"."kind" in ('receipt', 'invoice', 'warranty', 'manual', 'other'))
);
--> statement-breakpoint
CREATE TABLE "warranties_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"shop" text DEFAULT '' NOT NULL,
	"purchased_on" date NOT NULL,
	"price_minor" bigint,
	"currency" char(3),
	"warranty_months" integer,
	"ends_on" date NOT NULL,
	"serial_number" text DEFAULT '' NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"budget_transaction_id" uuid,
	"reminders_from" date DEFAULT current_date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "warranties_items_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "warranties_items_name_length" CHECK (char_length("warranties_items"."name") between 1 and 120),
	CONSTRAINT "warranties_items_shop_length" CHECK (char_length("warranties_items"."shop") <= 120),
	CONSTRAINT "warranties_items_price_valid" CHECK (coalesce(("warranties_items"."price_minor" is null and "warranties_items"."currency" is null) or ("warranties_items"."price_minor" between 0 and 100000000000 and "warranties_items"."currency" ~ '^[A-Z]{3}$'), false)),
	CONSTRAINT "warranties_items_months_range" CHECK ("warranties_items"."warranty_months" is null or "warranties_items"."warranty_months" between 1 and 600),
	CONSTRAINT "warranties_items_ends_after_purchase" CHECK ("warranties_items"."ends_on" >= "warranties_items"."purchased_on"),
	CONSTRAINT "warranties_items_serial_length" CHECK (char_length("warranties_items"."serial_number") <= 100),
	CONSTRAINT "warranties_items_notes_length" CHECK (char_length("warranties_items"."notes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "warranties_claims" ADD CONSTRAINT "warranties_claims_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_claims" ADD CONSTRAINT "warranties_claims_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."warranties_items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_files" ADD CONSTRAINT "warranties_files_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_files" ADD CONSTRAINT "warranties_files_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_files" ADD CONSTRAINT "warranties_files_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."warranties_items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_items" ADD CONSTRAINT "warranties_items_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "warranties_items" ADD CONSTRAINT "warranties_items_budget_transaction_id_budget_transactions_id_fk" FOREIGN KEY ("budget_transaction_id") REFERENCES "public"."budget_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "warranties_claims_item_idx" ON "warranties_claims" USING btree ("item_id","claimed_on");--> statement-breakpoint
CREATE INDEX "warranties_claims_owner_idx" ON "warranties_claims" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "warranties_files_file_idx" ON "warranties_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "warranties_files_owner_idx" ON "warranties_files" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "warranties_items_owner_ends_idx" ON "warranties_items" USING btree ("owner_id","ends_on");--> statement-breakpoint
CREATE INDEX "warranties_items_transaction_idx" ON "warranties_items" USING btree ("budget_transaction_id");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip', 'loan', 'parcel', 'warranty'));