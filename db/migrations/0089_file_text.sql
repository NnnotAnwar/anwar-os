CREATE TABLE "files_text" (
	"file_id" uuid PRIMARY KEY NOT NULL,
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"method" text,
	"reason" text DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"pages" integer,
	"attempts" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone,
	"extracted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "files_text_status_valid" CHECK ("files_text"."status" in ('pending', 'indexed', 'failed', 'skipped')),
	CONSTRAINT "files_text_method_valid" CHECK ("files_text"."method" is null or "files_text"."method" in ('text', 'pdf', 'ocr')),
	CONSTRAINT "files_text_reason_length" CHECK (char_length("files_text"."reason") <= 200),
	CONSTRAINT "files_text_content_length" CHECK (char_length("files_text"."content") <= 200000),
	CONSTRAINT "files_text_attempts_range" CHECK ("files_text"."attempts" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "files_text" ADD CONSTRAINT "files_text_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files_text" ADD CONSTRAINT "files_text_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "files_text_owner_status_idx" ON "files_text" USING btree ("owner_id","status","created_at");