CREATE TABLE "weather_alert_settings" (
	"owner_id" text PRIMARY KEY DEFAULT app.current_user_id() NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"air" boolean DEFAULT true NOT NULL,
	"weekdays" jsonb DEFAULT '[{"from":"07:00","to":"09:30"},{"from":"16:00","to":"20:00"}]'::jsonb NOT NULL,
	"weekend" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"before_events" boolean DEFAULT true NOT NULL,
	"muted_on" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weather_alert_settings_windows" CHECK (jsonb_typeof("weather_alert_settings"."weekdays") = 'array' and jsonb_array_length("weather_alert_settings"."weekdays") <= 3 and jsonb_typeof("weather_alert_settings"."weekend") = 'array' and jsonb_array_length("weather_alert_settings"."weekend") <= 3)
);
--> statement-breakpoint
ALTER TABLE "osbot_deliveries" DROP CONSTRAINT "osbot_deliveries_kind_valid";--> statement-breakpoint
ALTER TABLE "weather_alert_settings" ADD CONSTRAINT "weather_alert_settings_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "osbot_deliveries" ADD CONSTRAINT "osbot_deliveries_kind_valid" CHECK ("osbot_deliveries"."kind" in ('payment', 'weekly', 'budget-limit', 'monthly', 'brief', 'journal', 'document', 'closing', 'tips', 'task', 'birthday', 'people-nudge', 'maintenance', 'trip', 'loan', 'parcel', 'warranty', 'price', 'rain', 'air'));