ALTER TABLE "notes_notes" ADD COLUMN "icon" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD COLUMN "cover_file_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_cover_file_id_files_files_id_fk" FOREIGN KEY ("cover_file_id") REFERENCES "public"."files_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_owner_id_key" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_parent_fk" FOREIGN KEY ("owner_id","parent_id") REFERENCES "public"."notes_notes"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notes_notes_owner_parent_idx" ON "notes_notes" USING btree ("owner_id","parent_id");--> statement-breakpoint
CREATE INDEX "notes_notes_trash_idx" ON "notes_notes" USING btree ("owner_id","deleted_at" DESC NULLS LAST) WHERE "notes_notes"."deleted_at" is not null;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_not_own_parent" CHECK ("notes_notes"."parent_id" is distinct from "notes_notes"."id");--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_icon_length" CHECK (char_length("notes_notes"."icon") <= 16);