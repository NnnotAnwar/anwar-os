CREATE TABLE "ops_indexnow_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"trigger" text NOT NULL,
	"status" text NOT NULL,
	"http_status" integer,
	"url_count" integer DEFAULT 0 NOT NULL,
	"paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_indexnow_runs_trigger_valid" CHECK ("ops_indexnow_runs"."trigger" in ('deploy', 'content')),
	CONSTRAINT "ops_indexnow_runs_status_valid" CHECK ("ops_indexnow_runs"."status" in ('ok', 'failed')),
	CONSTRAINT "ops_indexnow_runs_http_status_range" CHECK ("ops_indexnow_runs"."http_status" is null or "ops_indexnow_runs"."http_status" between 100 and 599),
	CONSTRAINT "ops_indexnow_runs_url_count_range" CHECK ("ops_indexnow_runs"."url_count" >= 0),
	CONSTRAINT "ops_indexnow_runs_paths_size" CHECK (jsonb_typeof("ops_indexnow_runs"."paths") = 'array' and octet_length("ops_indexnow_runs"."paths"::text) <= 16384),
	CONSTRAINT "ops_indexnow_runs_error_length" CHECK (char_length("ops_indexnow_runs"."error") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "ops_indexnow_urls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"url" text NOT NULL,
	"lastmod" timestamp with time zone,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ops_indexnow_urls_owner_url_key" UNIQUE("owner_id","url"),
	CONSTRAINT "ops_indexnow_urls_url_format" CHECK (char_length("ops_indexnow_urls"."url") <= 2000 and "ops_indexnow_urls"."url" ~ '^https?://[^[:space:]]+$')
);
--> statement-breakpoint
ALTER TABLE "ops_indexnow_runs" ADD CONSTRAINT "ops_indexnow_runs_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ops_indexnow_urls" ADD CONSTRAINT "ops_indexnow_urls_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ops_indexnow_runs_owner_created_idx" ON "ops_indexnow_runs" USING btree ("owner_id","created_at" DESC NULLS LAST);