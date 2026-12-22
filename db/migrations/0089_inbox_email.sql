CREATE TABLE "inbox_files" (
	"owner_id" text DEFAULT app.current_user_id() NOT NULL,
	"item_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inbox_files_pkey" PRIMARY KEY("item_id","file_id")
);
--> statement-breakpoint
ALTER TABLE "inbox_items" DROP CONSTRAINT "inbox_items_source_valid";--> statement-breakpoint
ALTER TABLE "inbox_files" ADD CONSTRAINT "inbox_files_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_files" ADD CONSTRAINT "inbox_files_item_id_inbox_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inbox_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inbox_files" ADD CONSTRAINT "inbox_files_file_id_files_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inbox_files_file_idx" ON "inbox_files" USING btree ("file_id");--> statement-breakpoint
CREATE INDEX "inbox_files_owner_idx" ON "inbox_files" USING btree ("owner_id");--> statement-breakpoint
ALTER TABLE "inbox_items" ADD CONSTRAINT "inbox_items_source_valid" CHECK ("inbox_items"."source" in ('app', 'share', 'telegram', 'api', 'email'));