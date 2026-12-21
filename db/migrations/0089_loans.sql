CREATE TABLE "loans_loans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"direction" text NOT NULL,
	"what" text DEFAULT '' NOT NULL,
	"amount_minor" bigint,
	"currency" char(3),
	"person_id" uuid,
	"name" text NOT NULL,
	"started_on" date DEFAULT current_date NOT NULL,
	"expected_on" date,
	"remind_on" date NOT NULL,
	"reminders_from" date DEFAULT current_date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"photo_file_id" uuid,
	"status" text DEFAULT 'out' NOT NULL,
	"closed_on" date,
	"budget_transaction_id" uuid,
	"return_transaction_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loans_loans_direction_valid" CHECK ("loans_loans"."direction" in ('lent', 'borrowed')),
	CONSTRAINT "loans_loans_status_valid" CHECK ("loans_loans"."status" in ('out', 'returned', 'written_off')),
	CONSTRAINT "loans_loans_what_length" CHECK (char_length("loans_loans"."what") <= 200),
	CONSTRAINT "loans_loans_something" CHECK ("loans_loans"."what" <> '' or "loans_loans"."amount_minor" is not null),
	CONSTRAINT "loans_loans_money_valid" CHECK (coalesce(("loans_loans"."amount_minor" is null and "loans_loans"."currency" is null) or ("loans_loans"."amount_minor" between 1 and 100000000000 and "loans_loans"."currency" ~ '^[A-Z]{3}$'), false)),
	CONSTRAINT "loans_loans_name_length" CHECK (char_length("loans_loans"."name") between 1 and 120),
	CONSTRAINT "loans_loans_note_length" CHECK (char_length("loans_loans"."note") <= 2000),
	CONSTRAINT "loans_loans_expected_after_start" CHECK ("loans_loans"."expected_on" is null or "loans_loans"."expected_on" >= "loans_loans"."started_on"),
	CONSTRAINT "loans_loans_closed_valid" CHECK (("loans_loans"."status" = 'out') = ("loans_loans"."closed_on" is null))
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "loans_loans" ADD CONSTRAINT "loans_loans_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans_loans" ADD CONSTRAINT "loans_loans_person_id_people_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people_people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans_loans" ADD CONSTRAINT "loans_loans_photo_file_id_files_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loans_loans_owner_status_remind_idx" ON "loans_loans" USING btree ("owner_id","status","remind_on");--> statement-breakpoint
CREATE INDEX "loans_loans_person_idx" ON "loans_loans" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "loans_loans_photo_idx" ON "loans_loans" USING btree ("photo_file_id");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip', 'loan'));