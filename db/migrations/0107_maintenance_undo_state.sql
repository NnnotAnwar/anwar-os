ALTER TABLE "maintenance_log" ADD COLUMN "snoozed_until_before" date;--> statement-breakpoint
ALTER TABLE "maintenance_log" ADD COLUMN "reminders_from_before" date;