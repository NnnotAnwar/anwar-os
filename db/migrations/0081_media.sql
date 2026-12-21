CREATE TABLE "media_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'want' NOT NULL,
	"title" text NOT NULL,
	"creator" text DEFAULT '' NOT NULL,
	"year" integer,
	"cover_url" text DEFAULT '' NOT NULL,
	"rating" integer,
	"started_on" date,
	"finished_on" date,
	"notes" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"current_page" integer,
	"total_pages" integer,
	"season" integer,
	"episode" integer,
	"show_on_now" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_items_kind_valid" CHECK ("media_items"."kind" in ('book', 'film', 'series')),
	CONSTRAINT "media_items_status_valid" CHECK ("media_items"."status" in ('want', 'in_progress', 'done', 'dropped')),
	CONSTRAINT "media_items_title_length" CHECK (char_length("media_items"."title") between 1 and 300),
	CONSTRAINT "media_items_creator_length" CHECK (char_length("media_items"."creator") <= 200),
	CONSTRAINT "media_items_year_range" CHECK ("media_items"."year" is null or "media_items"."year" between -3000 and 2200),
	CONSTRAINT "media_items_cover_url" CHECK ("media_items"."cover_url" = '' or ("media_items"."cover_url" ~* '^https://' and char_length("media_items"."cover_url") <= 2048)),
	CONSTRAINT "media_items_url" CHECK ("media_items"."url" = '' or ("media_items"."url" ~* '^https?://' and char_length("media_items"."url") <= 2048)),
	CONSTRAINT "media_items_rating_range" CHECK ("media_items"."rating" is null or "media_items"."rating" between 1 and 5),
	CONSTRAINT "media_items_dates_order" CHECK ("media_items"."started_on" is null or "media_items"."finished_on" is null or "media_items"."finished_on" >= "media_items"."started_on"),
	CONSTRAINT "media_items_notes_length" CHECK (char_length("media_items"."notes") <= 5000),
	CONSTRAINT "media_items_tags_count" CHECK (cardinality("media_items"."tags") <= 20),
	CONSTRAINT "media_items_pages" CHECK (("media_items"."current_page" is null or "media_items"."current_page" between 0 and 100000) and ("media_items"."total_pages" is null or "media_items"."total_pages" between 1 and 100000)),
	CONSTRAINT "media_items_episodes" CHECK (("media_items"."season" is null or "media_items"."season" between 1 and 1000) and ("media_items"."episode" is null or "media_items"."episode" between 0 and 100000))
);
--> statement-breakpoint
ALTER TABLE "now_settings" ADD COLUMN "show_media" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "media_items" ADD CONSTRAINT "media_items_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "media_items_owner_status_idx" ON "media_items" USING btree ("owner_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_items_owner_finished_idx" ON "media_items" USING btree ("owner_id","finished_on" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "media_items_tags_idx" ON "media_items" USING gin ("tags");