ALTER TABLE "notes_notes" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_owner_id_key" UNIQUE("owner_id","id");--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_parent_fk" FOREIGN KEY ("owner_id","parent_id") REFERENCES "public"."notes_notes"("owner_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "notes_notes_owner_parent_idx" ON "notes_notes" USING btree ("owner_id","parent_id");--> statement-breakpoint
ALTER TABLE "notes_notes" ADD CONSTRAINT "notes_notes_not_own_parent" CHECK ("notes_notes"."parent_id" is distinct from "notes_notes"."id");
