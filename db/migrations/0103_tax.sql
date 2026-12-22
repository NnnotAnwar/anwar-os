CREATE TABLE "tax_item_files" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_item_files_pkey" PRIMARY KEY("item_id","file_id")
);
--> statement-breakpoint
CREATE TABLE "tax_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"year_id" uuid NOT NULL,
	"kind" text DEFAULT 'custom' NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'missing' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_items_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "tax_items_kind_shape" CHECK ("tax_items"."kind" ~ '^[a-z0-9-]{1,40}$'),
	CONSTRAINT "tax_items_title_length" CHECK (char_length("tax_items"."title") between 1 and 120),
	CONSTRAINT "tax_items_status_valid" CHECK ("tax_items"."status" in ('missing', 'requested', 'ready', 'not_needed')),
	CONSTRAINT "tax_items_note_length" CHECK (char_length("tax_items"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "tax_years" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"year" integer NOT NULL,
	"employers" text,
	"side_job" text,
	"declaration" text,
	"other_income" text,
	"foreign_income" text,
	"filing" text DEFAULT 'undecided' NOT NULL,
	"excluded_transactions" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tax_years_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "tax_years_owner_year_key" UNIQUE("owner_id","year"),
	CONSTRAINT "tax_years_year_range" CHECK ("tax_years"."year" between 2000 and 2100),
	CONSTRAINT "tax_years_employers_valid" CHECK ("tax_years"."employers" is null or "tax_years"."employers" in ('one', 'sequential', 'parallel', 'unsure')),
	CONSTRAINT "tax_years_side_job_valid" CHECK ("tax_years"."side_job" is null or "tax_years"."side_job" in ('withholding', 'advances', 'unsure')),
	CONSTRAINT "tax_years_declaration_valid" CHECK ("tax_years"."declaration" is null or "tax_years"."declaration" in ('yes', 'no', 'unsure')),
	CONSTRAINT "tax_years_other_income_valid" CHECK ("tax_years"."other_income" is null or "tax_years"."other_income" in ('none', 'small', 'over', 'unsure')),
	CONSTRAINT "tax_years_foreign_income_valid" CHECK ("tax_years"."foreign_income" is null or "tax_years"."foreign_income" in ('yes', 'no', 'unsure')),
	CONSTRAINT "tax_years_filing_valid" CHECK ("tax_years"."filing" in ('undecided', 'employer', 'paper', 'electronic', 'advisor')),
	CONSTRAINT "tax_years_excluded_size" CHECK (coalesce(array_length("tax_years"."excluded_transactions", 1), 0) <= 2000),
	CONSTRAINT "tax_years_notes_length" CHECK (char_length("tax_years"."notes") <= 2000)
);
--> statement-breakpoint
ALTER TABLE "tax_item_files" ADD CONSTRAINT "tax_item_files_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_item_files" ADD CONSTRAINT "tax_item_files_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_item_files" ADD CONSTRAINT "tax_item_files_item_fk" FOREIGN KEY ("owner_id","item_id") REFERENCES "public"."tax_items"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_items" ADD CONSTRAINT "tax_items_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_items" ADD CONSTRAINT "tax_items_year_fk" FOREIGN KEY ("owner_id","year_id") REFERENCES "public"."tax_years"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tax_years" ADD CONSTRAINT "tax_years_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tax_item_files_file_idx" ON "tax_item_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "tax_item_files_owner_idx" ON "tax_item_files" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "tax_items_year_idx" ON "tax_items" USING btree ("year_id","position");--> statement-breakpoint
CREATE INDEX "tax_items_owner_idx" ON "tax_items" USING btree ("owner_id");