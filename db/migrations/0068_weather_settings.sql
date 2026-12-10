CREATE TABLE "weather_settings" (
	"owner_id" text PRIMARY KEY DEFAULT app.current_user_id() NOT NULL,
	"place" text NOT NULL,
	"region" text DEFAULT '' NOT NULL,
	"latitude" double precision NOT NULL,
	"longitude" double precision NOT NULL,
	"timezone" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weather_settings_place" CHECK (char_length("weather_settings"."place") between 1 and 80 and char_length("weather_settings"."region") <= 120 and char_length("weather_settings"."timezone") between 1 and 64),
	CONSTRAINT "weather_settings_coordinates" CHECK ("weather_settings"."latitude" between -90 and 90 and "weather_settings"."longitude" between -180 and 180)
);
--> statement-breakpoint
ALTER TABLE "weather_settings" ADD CONSTRAINT "weather_settings_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "auth"."user"("id") ON DELETE cascade ON UPDATE no action;