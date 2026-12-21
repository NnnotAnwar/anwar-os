CREATE TABLE "people_gifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"person_id" uuid NOT NULL,
	"idea" text NOT NULL,
	"url" text,
	"price_minor" integer,
	"currency" text,
	"given_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_gifts_idea_length" CHECK (char_length("people_gifts"."idea") between 1 and 200),
	CONSTRAINT "people_gifts_url_valid" CHECK ("people_gifts"."url" is null or (char_length("people_gifts"."url") <= 2000 and "people_gifts"."url" ~* '^https?://')),
	CONSTRAINT "people_gifts_price_valid" CHECK (("people_gifts"."price_minor" is null) = ("people_gifts"."currency" is null) and ("people_gifts"."price_minor" is null or "people_gifts"."price_minor" >= 0) and ("people_gifts"."currency" is null or "people_gifts"."currency" ~ '^[A-Z]{3}$'))
);
--> statement-breakpoint
CREATE TABLE "people_interactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"person_id" uuid NOT NULL,
	"day" date NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_interactions_note_length" CHECK (char_length("people_interactions"."note") <= 280)
);
--> statement-breakpoint
CREATE TABLE "people_people" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"name" text NOT NULL,
	"photo_file_id" uuid,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"birthday_month" smallint,
	"birthday_day" smallint,
	"birthday_year" smallint,
	"contacts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"contact_every_days" integer,
	"notes" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "people_people_owner_id_key" UNIQUE("owner_id","id"),
	CONSTRAINT "people_people_name_length" CHECK (char_length("people_people"."name") between 1 and 120),
	CONSTRAINT "people_people_notes_length" CHECK (char_length("people_people"."notes") <= 5000),
	CONSTRAINT "people_people_tags_valid" CHECK (cardinality("people_people"."tags") <= 12 and array_position("people_people"."tags", null) is null and char_length(array_to_string("people_people"."tags", '')) <= 400),
	CONSTRAINT "people_people_birthday_valid" CHECK (("people_people"."birthday_month" is null) = ("people_people"."birthday_day" is null)
        and ("people_people"."birthday_year" is null or "people_people"."birthday_month" is not null)
        and ("people_people"."birthday_month" is null or "people_people"."birthday_month" between 1 and 12)
        and ("people_people"."birthday_day" is null or "people_people"."birthday_day" between 1 and case when "people_people"."birthday_month" = 2 then 29 when "people_people"."birthday_month" in (4, 6, 9, 11) then 30 else 31 end)
        and ("people_people"."birthday_year" is null or "people_people"."birthday_year" between 1900 and 2100)),
	CONSTRAINT "people_people_contacts_valid" CHECK (jsonb_typeof("people_people"."contacts") = 'array' and jsonb_array_length("people_people"."contacts") <= 20),
	CONSTRAINT "people_people_contact_every_range" CHECK ("people_people"."contact_every_days" is null or "people_people"."contact_every_days" between 1 and 730)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "people_gifts" ADD CONSTRAINT "people_gifts_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_gifts" ADD CONSTRAINT "people_gifts_person_fk" FOREIGN KEY ("owner_id","person_id") REFERENCES "public"."people_people"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_interactions" ADD CONSTRAINT "people_interactions_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_interactions" ADD CONSTRAINT "people_interactions_person_fk" FOREIGN KEY ("owner_id","person_id") REFERENCES "public"."people_people"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_people" ADD CONSTRAINT "people_people_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_people" ADD CONSTRAINT "people_people_photo_file_id_files_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_gifts_person_idx" ON "people_gifts" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "people_gifts_owner_idx" ON "people_gifts" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "people_interactions_person_day_idx" ON "people_interactions" USING btree ("person_id","day" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "people_interactions_owner_idx" ON "people_interactions" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "people_people_owner_name_idx" ON "people_people" USING btree ("owner_id","name");--> statement-breakpoint
CREATE INDEX "people_people_photo_idx" ON "people_people" USING btree ("photo_file_id");--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge'));